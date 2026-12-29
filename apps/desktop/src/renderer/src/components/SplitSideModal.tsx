import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Loader2, X } from 'lucide-react'
import type React from 'react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { suggestedCount, trackRanges } from '../../../shared/sideCuts'
import type { Side, SideRelease } from '../../../shared/sides'
import type { Release, ReleaseTrack, SearchResult, SplitPiece } from '../../../shared/types'
import { useCueAudition } from '../hooks/useCueAudition'
import { useLatest } from '../hooks/useLatest'
import { useScrollAffordance } from '../hooks/useScrollAffordance'
import { useWaveform } from '../hooks/useWaveform'
import { cancellableAnalysisOptions } from '../lib/analysisQueries'
import { baseName } from '../lib/baseName'
import { PRIMARY_BUTTON, SECONDARY_BUTTON, SECONDARY_BUTTON_SMALL } from '../lib/buttons'
import { formatTime } from '../lib/duration'
import { releaseQueryOptions } from '../lib/fetchRelease'
import { lastInputWasKeyboard } from '../lib/inputModality'
import { cleanIpcError, errorKeyOf, mainErrorMessage } from '../lib/ipcError'
import { isTypingTarget, pressesOnSpace } from '../lib/keymap'
import { readLabelPage } from '../lib/labelPage'
import { convertedAgain, planRecut, type RecutPiece, sameSongs } from '../lib/recut'
import { durationDiffers, trackDisplayTitle, trackLabel } from '../lib/release'
import {
  correct,
  entryOf,
  matchSide,
  rankedCuts,
  type SideMatch,
  sameMatch,
  savedMatch,
  stillThere,
} from '../lib/sideMatch'
import { sideQuery } from '../lib/sideQuery'
import { pieceName, piecePositions } from '../lib/sideRelease'
import {
  addCut,
  handCuts,
  leftOut,
  moveCut,
  NO_CUTS,
  nearestCut,
  type PlacedCut,
  removeCut,
  type SideSplit,
  type Stretch,
  sideLength,
  splitInto,
  takeCuts,
} from '../lib/sideSplit'
import { WINDOW_SCROLL } from '../lib/windowScroll'
import type { TrackItem } from '../types'
import { AuditionButton } from './AuditionButton'
import { CountStepper } from './CountStepper'
import { LengthWarning } from './LengthWarning'
import { GRADE_MARK } from './LoudnessReadout'
import { ModalCloseButton, ModalHeader } from './ModalHeader'
import { ModalShell } from './ModalShell'
import { ScrollFade } from './ScrollFade'
import { Select } from './Select'
import { type SideSearch, SplitSideSearch } from './SplitSideSearch'
import { SplitSideWave } from './SplitSideWave'
import { Tooltip } from './Tooltip'

const HEAR_AROUND_SEC = 5
// splitSide refuses a shorter piece, and with it the whole side.
const MIN_TRACK_SEC = 1
// The search takes the very box of the list, so that swapping them moves nothing. Five rows and
// a half: cut off at the edge of a row, a longer list looks complete.
const LIST_BOX = 'h-[242px] min-h-0 shrink'
const LIST = `${LIST_BOX} ${WINDOW_SCROLL}`
const ROW = 'flex h-11 items-center gap-3 border-b border-[var(--color-line)] text-sm'
const SKELETON_ROWS = [0, 1, 2]

const seconds = ({ startSec, endSec }: Stretch): number => endSec - startSec

// The new files, each with its place in the recording, and what they were cut by.
export interface SideResult {
  paths: string[]
  ranges: Stretch[]
  cuts: PlacedCut[]
  release?: SideRelease
}

// What main answers to a recut, and what each new range is made of.
export type Recut = Awaited<ReturnType<typeof window.api.resplitSide>> & {
  result: SideResult
  plan: RecutPiece[]
  // Another record, or another track of it on some song. A number that only moved is neither.
  releaseChanged: boolean
}

const UNASSIGNED = 'none'

function Warning({ testid, children }: { testid: string; children: string }): React.JSX.Element {
  return (
    <span data-testid={testid} className="flex shrink-0 items-center gap-1.5 text-xs text-warn">
      <span aria-hidden="true" className={GRADE_MARK.warn.className} />
      {children}
    </span>
  )
}

// Which track of the release a row is, shown as its title until it is pressed.
function Entry({
  row,
  match,
  onCorrect,
}: {
  row: number
  match: SideMatch
  onCorrect: (entry: ReleaseTrack | undefined) => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const entries = [...match.side, ...match.others]
  const entry = entryOf(match, row)
  return (
    // The menu brings its own padding, and the title keeps the line of the plain names.
    <div className="-ml-2 min-w-0 flex-1">
      <Select
        bare
        portal
        testid={`split-side-entry-${row}`}
        label={tr('splitSide.track', { n: row + 1 })}
        labelClass={entry ? 'text-sm text-fg' : 'text-sm'}
        value={entry ? String(entries.indexOf(entry)) : UNASSIGNED}
        onChange={(value) => onCorrect(value === UNASSIGNED ? undefined : entries[Number(value)])}
        options={[
          ...entries.map((track, i) => ({
            value: String(i),
            label: trackLabel(track),
            short: trackDisplayTitle(track),
          })),
          { value: UNASSIGNED, label: tr('match.unassigned') },
        ]}
      />
    </div>
  )
}

function Tracks({
  tracks,
  entries,
  match,
  gone,
  rewritten,
  noGapBefore,
  playing,
  waiting,
  onPlay,
  onCorrect,
}: {
  tracks: readonly Stretch[]
  entries: readonly (ReleaseTrack | undefined)[]
  match: SideMatch | null
  // Its song was taken off the list, so nothing comes of the row.
  gone: (index: number) => boolean
  // Its file is written again when the cuts of a side already split are updated.
  rewritten: (index: number) => boolean
  noGapBefore: (index: number) => boolean
  // The track that sounds, null with none.
  playing: number | null
  waiting: boolean
  onPlay: (index: number) => void
  onCorrect: (index: number, entry: ReleaseTrack | undefined) => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const positions = piecePositions(entries, match?.side)
  const { ref, moreBelow } = useScrollAffordance<HTMLUListElement>([tracks.length])
  return (
    <>
      <ul ref={ref} data-testid="split-side-list" className={LIST}>
        {tracks.map((track, i) => {
          const length = seconds(track)
          const entry = entries[i]
          return (
            <li
              // biome-ignore lint/suspicious/noArrayIndexKey: the row keeps its open menu when its entry, and with it its position, changes.
              key={i}
              data-testid={`split-side-track-${i}`}
              data-gone={gone(i) || undefined}
              className={`${ROW} ${gone(i) ? 'opacity-40' : ''}`}
            >
              <AuditionButton
                testid={`split-side-hear-${i}`}
                label={tr('splitSide.hearTrack', { n: i + 1 })}
                playing={playing === i}
                waiting={waiting}
                disabled={length < MIN_TRACK_SEC}
                onClick={() => onPlay(i)}
              />
              <span className="min-w-7 shrink-0 text-fg-faint tabular-nums">{positions[i]}</span>
              {match && !gone(i) ? (
                <Entry row={i} match={match} onCorrect={(next) => onCorrect(i, next)} />
              ) : (
                <span className="min-w-0 flex-1 truncate">
                  {entry ? trackDisplayTitle(entry) : tr('splitSide.track', { n: i + 1 })}
                </span>
              )}
              {gone(i) ? null : length < MIN_TRACK_SEC ? (
                <Warning testid="split-side-too-short">{tr('splitSide.tooShort')}</Warning>
              ) : entry && durationDiffers(length, entry.duration) ? (
                <LengthWarning
                  testid="split-side-length-warning"
                  label={tr('match.lengthMismatch', {
                    track: entry.duration,
                    length: formatTime(length),
                  })}
                />
              ) : (
                noGapBefore(i) && (
                  <Warning testid="split-side-no-gap">{tr('splitSide.noGap')}</Warning>
                )
              )}
              {rewritten(i) && (
                <span data-testid="split-side-rewritten" className="shrink-0 text-xs text-fg-dim">
                  {tr('splitSide.rewritten')}
                </span>
              )}
              <span
                data-testid="split-side-length"
                className="min-w-12 shrink-0 text-right tabular-nums"
              >
                {formatTime(length)}
              </span>
            </li>
          )
        })}
      </ul>
      <ScrollFade testid="split-side-list-fade" show={moreBelow} />
    </>
  )
}

function TracksSkeleton(): React.JSX.Element {
  return (
    <div data-testid="split-side-list-loading" className={LIST}>
      {SKELETON_ROWS.map((row) => (
        <div key={row} className={ROW}>
          <span className="ml-10 h-3 w-7 skeleton-sweep rounded bg-[var(--color-panel-2)]" />
          <span className="h-3 w-24 skeleton-sweep rounded bg-[var(--color-panel-2)]" />
          <span className="ml-auto h-3 w-9 skeleton-sweep rounded bg-[var(--color-panel-2)]" />
        </div>
      ))}
    </div>
  )
}

// Cuts one side of a record, recorded in a single file, into its tracks. Nothing is written
// until the main button is pressed, and the recording is never touched. With `recut` it opens on
// the cuts of a side already split, and writes only the songs whose cuts move.
export function SplitSideModal({
  track,
  onClose,
  onSplit,
  recut,
}: {
  track: TrackItem
  onClose: () => void
  onSplit: (result: SideResult) => void
  recut?: {
    side: Side
    // The rows of its songs still in the list.
    tracks: TrackItem[]
    // Whether the file of a song is a finished one, which the new cuts leave where it is.
    isFinished?: (song: TrackItem) => boolean
    write: (pieces: SplitPiece[], plan: RecutPiece[]) => ReturnType<typeof window.api.resplitSide>
    onRecut: (recut: Recut) => void
  }
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const { inputPath } = track
  const { data: wave } = useWaveform(inputPath, true)
  // Not kept once the window closes: a side is split once, and its levels are thousands.
  const { data: levels, isPending: loading } = useQuery({
    ...cancellableAnalysisOptions('sideLevels', inputPath, () => window.api.sideLevels(inputPath)),
    gcTime: 0,
  })

  const savedCuts = recut?.side.cuts
  const proposed = useMemo(() => {
    if (savedCuts) return { ...NO_CUTS, cuts: savedCuts }
    return levels ? splitInto(levels, NO_CUTS, suggestedCount(levels)) : NO_CUTS
  }, [levels, savedCuts])
  const [changed, setChanged] = useState<SideSplit | null>(null)
  const split = changed ?? proposed
  const { cuts } = split
  const lengthSec = levels ? sideLength(levels) : (wave?.durationSec ?? track.duration ?? 0)
  const tracks = useMemo(
    () => (levels ? trackRanges(levels, cuts) : [{ startSec: 0, endSec: lengthSec }]),
    [levels, cuts, lengthSec],
  )
  const songs = recut?.side.songs
  const songRows = recut?.tracks
  const planOf = (ranges: readonly Stretch[]): RecutPiece[] | undefined =>
    songs && songRows && planRecut(songs, [...ranges], new Set(songRows.map((t) => t.id)))
  const plan = levels ? planOf(tracks) : undefined
  const isGone = (index: number): boolean => plan?.[index]?.kind === 'gone'
  // What a range whose song left the list holds goes nowhere either.
  const dimmedIn = (ranges: readonly Stretch[]): Stretch[] => {
    const pieces = planOf(ranges)
    return [...leftOut(ranges, lengthSec), ...ranges.filter((_, i) => pieces?.[i].kind === 'gone')]
  }
  const stretches = levels ? dimmedIn(tracks) : []
  const [match, setMatch] = useState<SideMatch | null>(() =>
    recut?.side.release ? savedMatch(recut.side.release) : null,
  )
  // The same release had nobody touched it, carried through the cuts as `match` is: a cut more
  // moves the entries down the list, and that is not picking another.
  const [untouched, setUntouched] = useState(match)
  const ranked = useMemo(
    () => (levels && match ? rankedCuts(levels, match) : undefined),
    [levels, match],
  )
  const oneMore = useMemo(
    () => (levels ? splitInto(levels, split, cuts.length + 2, ranked) : split),
    [levels, split, cuts, ranked],
  )
  const entries = tracks.map((_, i) => (match ? entryOf(match, i) : undefined))
  const listed = tracks.map((_, i) => i).filter((i) => !isGone(i))
  const releaseChanged = !!recut && !sameMatch(match, untouched, listed)
  const asItWas = !!plan && !!songs && sameSongs(plan, songs) && !releaseChanged
  const comeBack = plan && songRows ? convertedAgain(plan, songRows, recut?.isFinished) : 0
  // Kept as a second, so the lane stays by the same music when the number changes.
  const [lookingAt, setLookingAt] = useState(0)
  const selected = nearestCut(cuts, lookingAt)

  const [writing, setWriting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const audition = useCueAudition(inputPath, true, () => {})
  const [heard, setHeard] = useState<number | 'cut' | null>(null)
  const sounding = audition.playing ? heard : null
  function hear(what: number | 'cut', { startSec, endSec }: Stretch): void {
    audition.pause()
    if (sounding === what) return
    setHeard(what)
    audition.toggle(startSec * 1000, endSec * 1000)
  }
  function hearCut(): void {
    const sec = cuts[selected]?.sec
    if (sec !== undefined)
      hear('cut', { startSec: sec - HEAR_AROUND_SEC, endSec: sec + HEAR_AROUND_SEC })
  }

  function change(next: SideSplit): void {
    audition.pause()
    setChanged(next)
  }
  // The number last asked for by hand, for when the release that brought another goes.
  const asked = useRef<number | null>(null)
  function recount(next: SideSplit): void {
    if (!levels || next === split) return
    asked.current = next.cuts.length + 1
    const ranges = trackRanges(levels, next.cuts)
    if (match) setMatch(stillThere(match, tracks, ranges))
    if (untouched) setUntouched(stillThere(untouched, tracks, ranges))
    change(next)
  }
  function count(tracksWanted: number): void {
    if (!levels) return
    const next = splitInto(levels, split, tracksWanted, ranked)
    // The new one is shown from close up: with no gap left it is only half a track, to be moved.
    const added = next.cuts.find((cut) => !cuts.includes(cut))
    if (added) setLookingAt(added.sec)
    recount(next)
  }
  function add(sec: number): void {
    if (!levels) return
    setLookingAt(sec)
    recount(addCut(levels, split, sec))
  }
  function remove(index: number): void {
    recount(removeCut(split, index))
    if (cuts.length === 1) contentRef.current?.focus()
  }
  function move(index: number, sec: number): void {
    if (!levels) return
    const next = moveCut(levels, split, index, sec)
    setLookingAt(next.cuts[index].sec)
    if (next !== split) change(next)
  }

  const [searching, setSearching] = useState(false)
  const [search, setSearch] = useState<SideSearch>(() => ({
    query: sideQuery(track),
    typed: false,
  }))
  const queryClient = useQueryClient()
  const [picked, setPicked] = useState<SearchResult | null>(null)
  // Counts what was asked for, so that a release that arrives late finds it is not the last.
  const pick = useRef(0)
  function forgetPick(): void {
    pick.current++
    setPicked(null)
  }
  // What held the focus goes away with the search or the release.
  function refocus(): void {
    const next = lastInputWasKeyboard() ? wordRef : contentRef
    next.current?.focus()
  }
  function openSearch(): void {
    setError(null)
    setSearching(true)
  }
  function leaveSearch(): void {
    forgetPick()
    setError(null)
    setSearching(false)
    refocus()
  }
  // Reads the cuts of when the release arrives: one can be moved while it is on its way.
  const take = useLatest((release: Release): void => {
    const next = levels ? matchSide(levels, readLabelPage(release, track.meta.artist)) : null
    if (!levels || !next) {
      setPicked(null)
      setError(tr('splitSide.noTracks'))
      return
    }
    const taken = takeCuts(split, next.cuts)
    change(taken)
    if (untouched) setUntouched(stillThere(untouched, tracks, trackRanges(levels, taken.cuts)))
    setMatch(next)
    leaveSearch()
  })
  async function choose(result: SearchResult): Promise<void> {
    const mine = ++pick.current
    setError(null)
    setPicked(result)
    try {
      const release = await queryClient.fetchQuery(releaseQueryOptions(result, 'high'))
      if (mine === pick.current) take.current(release)
    } catch (e) {
      if (mine !== pick.current) return
      setPicked(null)
      setError(mainErrorMessage(e, tr, tr('editor.releaseError')))
    }
  }
  function removeRelease(): void {
    if (!levels) return
    // The cuts of a side already split are the DJ's, whichever release they came from.
    if (!recut) change(splitInto(levels, handCuts(split), asked.current ?? suggestedCount(levels)))
    setMatch(null)
    refocus()
  }

  function close(): void {
    if (writing) return
    // The window takes a moment to leave, and a release must not land on it meanwhile.
    forgetPick()
    audition.stop()
    onClose()
  }
  async function write(): Promise<void> {
    if (writing) return
    // Its hold on the file goes too.
    audition.stop()
    forgetPick()
    setError(null)
    setWriting(true)
    const positions = piecePositions(entries, match?.side)
    try {
      const pieces = tracks.map((range, i) => ({
        name: pieceName(positions[i], entries[i]),
        ...range,
      }))
      const resultOf = (paths: string[]): SideResult => ({
        paths,
        ranges: tracks,
        cuts,
        release: match
          ? {
              release: match.release,
              side: match.side,
              others: match.others,
              cuts: match.cuts,
              entries: entries.map((entry) => entry ?? null),
            }
          : undefined,
      })
      // Still writing for the window as it leaves, or its button would flash back.
      if (recut && plan) {
        const moved = pieces.filter((_, i) => plan[i].kind === 'write')
        const written = await recut.write(moved, plan)
        recut.onRecut({ ...written, result: resultOf(written.paths), plan, releaseChanged })
      } else onSplit(resultOf(await window.api.splitSide(inputPath, pieces)))
    } catch (e) {
      setWriting(false)
      const cancelled =
        e instanceof Error && errorKeyOf(cleanIpcError(e.message)) === 'conversionCancelled'
      if (!cancelled) setError(mainErrorMessage(e, tr, tr('editor.processError')))
    }
  }

  const wordRef = useRef<HTMLButtonElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  // The focus would start on the first button, the one that takes a track away, and Return
  // or Space by habit would press it.
  useLayoutEffect(() => contentRef.current?.focus(), [])
  const onKey = useLatest((e: KeyboardEvent): void => {
    // A question raised over this window leaves it inert, and the keys are the question's.
    const dialog = contentRef.current?.parentElement
    if (e.defaultPrevented || e.isComposing || dialog?.closest('[inert]')) return
    if (e.key === 'Escape') {
      // Its own from here: with the window gone, the app would clear the selection on it.
      e.preventDefault()
      if (searching && !writing) leaveSearch()
      else close()
      return
    }
    const focused = document.activeElement as HTMLElement | null
    if ((e.key === 'Delete' || e.key === 'Backspace') && !isTypingTarget(focused)) {
      e.preventDefault()
      if (!writing && !e.repeat && selected >= 0) remove(selected)
      return
    }
    if (e.key !== ' ' || isTypingTarget(focused) || pressesOnSpace(focused)) return
    e.preventDefault()
    if (writing || e.repeat) return
    if (audition.playing) audition.pause()
    else hearCut()
  })
  useEffect(() => {
    const listener = (e: KeyboardEvent): void => onKey.current(e)
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [onKey])

  const title = recut ? tr('side.recut') : tr('splitSide.title')
  const labelFor = (count: number): string =>
    recut ? tr('splitSide.update', { count }) : tr('splitSide.split', { count })
  // A recut says how many songs it changes: the ones it writes again, or all of them when
  // another track of the record gives them new tags.
  const written = listed.filter((i) => plan?.[i]?.kind === 'write').length
  const updated = releaseChanged || written === 0 ? listed.length : written
  const label = loading
    ? title
    : recut && asItWas
      ? tr('splitSide.unchanged')
      : labelFor(recut ? updated : listed.length)
  const unwritable = recut ? asItWas || listed.length === 0 : tracks.length < 2
  const reason = loading
    ? null
    : !levels
      ? tr('splitSide.unread')
      : !recut && proposed.cuts.length === 0 && cuts.length === 0
        ? tr('splitSide.noGaps')
        : null

  const word = searching
    ? tr('musicReview.back')
    : (match?.release.title ?? tr('splitSide.findRelease'))

  return (
    <ModalShell
      onClose={close}
      backdropTestId="split-side-backdrop"
      dialogTestId="split-side-modal"
      labelledBy="split-side-title"
      className="flex h-[736px] w-[920px] max-w-[94vw] flex-col rounded-2xl bg-[var(--color-panel)] p-6"
    >
      <ModalHeader
        id="split-side-title"
        title={title}
        below={
          <div className="flex h-7 items-center gap-1 text-sm">
            <p className="mr-2 min-w-0 flex-1 truncate text-fg-dim">{baseName(inputPath)}</p>
            {match && !searching && (
              <button
                type="button"
                data-testid="split-side-release-remove"
                aria-label={tr('splitSide.removeRelease')}
                disabled={writing}
                onClick={removeRelease}
                className="press flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-fg-muted hover:bg-[var(--color-hover)] hover:text-fg disabled:opacity-40"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                <Tooltip label={tr('splitSide.removeRelease')} />
              </button>
            )}
            <button
              ref={wordRef}
              type="button"
              data-testid="split-side-release"
              aria-description={match && !searching ? tr('splitSide.findRelease') : undefined}
              disabled={!levels || writing}
              onClick={searching ? leaveSearch : openSearch}
              className={`${SECONDARY_BUTTON_SMALL} -mr-3 max-w-1/2 shrink-0`}
            >
              <span className="truncate">
                {match && !searching && <Tooltip label={word} />}
                {word}
              </span>
            </button>
          </div>
        }
      >
        <ModalCloseButton testid="split-side-close" onClose={close} />
      </ModalHeader>
      <div
        ref={contentRef}
        data-testid="split-side-content"
        tabIndex={-1}
        inert={writing}
        className={`flex min-h-0 flex-col outline-none focus-visible:shadow-none ${writing ? 'opacity-60' : ''}`}
      >
        <SplitSideWave
          inputPath={inputPath}
          wave={wave}
          lengthSec={lengthSec}
          cuts={cuts}
          stretches={stretches}
          stretchesAt={(index, sec) => {
            if (!levels) return stretches
            const moved = moveCut(levels, split, index, sec)
            return dimmedIn(trackRanges(levels, moved.cuts))
          }}
          selected={selected}
          onSelect={(i) => setLookingAt(cuts[i].sec)}
          onMove={move}
          onAdd={add}
          playing={sounding === 'cut'}
          waiting={audition.loading}
          onPlay={hearCut}
        />
        <div className="mt-2 flex h-12 shrink-0 items-center gap-2.5 border-b border-[var(--color-line)] text-sm">
          <span>{tr('common.trackList')}</span>
          <CountStepper
            value={loading ? null : tracks.length}
            min={1}
            max={oneMore.cuts.length + 1}
            onChange={count}
            labels={{ fewer: tr('splitSide.fewer'), more: tr('splitSide.more') }}
            testids={{
              fewer: 'split-side-fewer',
              value: 'split-side-count',
              more: 'split-side-more',
            }}
          />
        </div>
        {loading ? (
          <TracksSkeleton />
        ) : searching ? (
          <SplitSideSearch
            track={track}
            search={search}
            loading={picked}
            className={LIST_BOX}
            onSearch={(next) => {
              // The user has moved on from the release that was loading, or that failed.
              forgetPick()
              setError(null)
              setSearch(next)
            }}
            onPick={(result) => void choose(result)}
          />
        ) : (
          <Tracks
            tracks={tracks}
            entries={entries}
            match={match}
            gone={isGone}
            rewritten={(i) => plan?.[i]?.kind === 'write'}
            noGapBefore={(i) => i > 0 && !cuts[i - 1].gap}
            playing={typeof sounding === 'number' ? sounding : null}
            waiting={audition.loading}
            onPlay={(i) => hear(i, tracks[i])}
            onCorrect={(i, entry) => match && setMatch(correct(match, i, entry))}
          />
        )}
      </div>
      <div className="mt-auto flex shrink-0 items-center gap-2 pt-4">
        <p
          data-testid="split-side-reason"
          role={error ? 'alert' : undefined}
          className={`min-w-0 flex-1 text-xs ${error ? 'text-danger' : 'text-fg-dim'}`}
        >
          {error ??
            (comeBack > 0 ? (
              <span data-testid="split-side-converted" className="text-warn">
                <span
                  aria-hidden="true"
                  className={`mr-1.5 inline-block ${GRADE_MARK.warn.className}`}
                />
                {tr('splitSide.convertedAgain', { count: comeBack })}
              </span>
            ) : (
              reason
            ))}
        </p>
        <button
          type="button"
          data-testid="split-side-cancel"
          onClick={() => (writing ? void window.api.cancelSplitSide(inputPath) : close())}
          className={SECONDARY_BUTTON}
        >
          {tr('common.cancel')}
        </button>
        <button
          type="button"
          data-testid="split-side-split"
          aria-label={label}
          aria-busy={writing || undefined}
          disabled={!levels || unwritable || listed.some((i) => seconds(tracks[i]) < MIN_TRACK_SEC)}
          onClick={() => void write()}
          className={`${PRIMARY_BUTTON} grid justify-items-center tabular-nums`}
        >
          {/* As wide as its longest words, so neither the number nor the wait moves Cancel. */}
          {[title, labelFor(10), ...(recut ? [tr('splitSide.unchanged')] : [])].map((words) => (
            <span key={words} aria-hidden="true" className="invisible col-start-1 row-start-1">
              {words}
            </span>
          ))}
          <span className={`col-start-1 row-start-1 ${writing ? 'invisible' : ''}`}>{label}</span>
          {writing && (
            <Loader2
              className="col-start-1 row-start-1 h-4 w-4 animate-spin self-center motion-reduce:animate-none"
              aria-hidden="true"
            />
          )}
        </button>
      </div>
    </ModalShell>
  )
}
