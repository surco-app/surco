import { useQuery } from '@tanstack/react-query'
import { Loader2, Minus, Plus } from 'lucide-react'
import type React from 'react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { mostTracks, suggestedCount, trackRanges } from '../../../shared/sideCuts'
import { type CueAudition, useCueAudition } from '../hooks/useCueAudition'
import { useLatest } from '../hooks/useLatest'
import { useWaveform } from '../hooks/useWaveform'
import { cancellableAnalysisOptions } from '../lib/analysisQueries'
import { baseName } from '../lib/baseName'
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from '../lib/buttons'
import { formatTime } from '../lib/duration'
import { cleanIpcError, errorKeyOf, mainErrorMessage } from '../lib/ipcError'
import { pressesOnSpace } from '../lib/keymap'
import {
  leftOut,
  moveCut,
  NO_CUTS,
  nearestCut,
  type SideSplit,
  type Stretch,
  sideLength,
  splitInto,
} from '../lib/sideSplit'
import { WINDOW_SCROLL } from '../lib/windowScroll'
import type { TrackItem } from '../types'
import { GRADE_MARK } from './LoudnessReadout'
import { ModalCloseButton, ModalHeader } from './ModalHeader'
import { ModalShell } from './ModalShell'
import { PlayIcon, SplitSideWave } from './SplitSideWave'
import { Tooltip } from './Tooltip'

const HEAR_AROUND_SEC = 5
// splitSide refuses a shorter piece, and with it the whole side.
const MIN_TRACK_SEC = 1
const LIST = `h-[220px] shrink ${WINDOW_SCROLL}`
const ROW = 'flex h-11 items-center gap-3 border-b border-[var(--color-line)] text-sm'
const SKELETON_ROWS = [0, 1, 2]

const seconds = ({ startSec, endSec }: Stretch): number => endSec - startSec

// Which side of the record it is nobody has said, so the tracks count from A1.
const position = (index: number): string => `A${index + 1}`

function Step({
  testid,
  label,
  off,
  onPress,
  children,
}: {
  testid: string
  label: string
  off: boolean
  onPress: () => void
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <button
      type="button"
      data-testid={testid}
      aria-label={label}
      // Not disabled: that would drop the focus on the last press, and the next one of Space
      // would play the cut instead of pressing.
      aria-disabled={off || undefined}
      onClick={off ? undefined : onPress}
      className="press relative flex h-7 w-7 items-center justify-center rounded-md bg-[var(--color-strip)] hover:bg-[var(--color-hover)] aria-disabled:opacity-40 aria-disabled:hover:bg-[var(--color-strip)]"
    >
      {children}
      <Tooltip label={label} />
    </button>
  )
}

function Warning({ testid, children }: { testid: string; children: string }): React.JSX.Element {
  return (
    <span data-testid={testid} className="flex shrink-0 items-center gap-1.5 text-xs text-warn">
      <span aria-hidden="true" className={GRADE_MARK.warn.className} />
      {children}
    </span>
  )
}

function Tracks({
  tracks,
  noGapBefore,
  playing,
  waiting,
  onPlay,
}: {
  tracks: readonly Stretch[]
  noGapBefore: (index: number) => boolean
  // The track that sounds, null with none.
  playing: number | null
  waiting: boolean
  onPlay: (index: number) => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  return (
    <ul className={LIST}>
      {tracks.map((track, i) => {
        const tooShort = seconds(track) < MIN_TRACK_SEC
        const hear = tr('splitSide.hearTrack', { n: i + 1 })
        return (
          <li key={position(i)} data-testid={`split-side-track-${i}`} className={ROW}>
            <button
              type="button"
              data-testid={`split-side-hear-${i}`}
              aria-label={hear}
              aria-pressed={playing === i}
              disabled={tooShort}
              onClick={() => onPlay(i)}
              className="press relative flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--color-accent)] hover:bg-[var(--color-hover)] disabled:opacity-40 disabled:hover:bg-transparent"
            >
              <PlayIcon playing={playing === i} waiting={waiting} />
              <Tooltip label={hear} />
            </button>
            <span className="w-7 shrink-0 text-fg-faint tabular-nums">{position(i)}</span>
            <span className="min-w-0 flex-1 truncate">{tr('splitSide.track', { n: i + 1 })}</span>
            {tooShort ? (
              <Warning testid="split-side-too-short">{tr('splitSide.tooShort')}</Warning>
            ) : (
              noGapBefore(i) && (
                <Warning testid="split-side-no-gap">{tr('splitSide.noGap')}</Warning>
              )
            )}
            <span
              data-testid="split-side-length"
              className="min-w-12 shrink-0 text-right tabular-nums"
            >
              {formatTime(seconds(track))}
            </span>
          </li>
        )
      })}
    </ul>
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
// until the main button is pressed, and the recording is never touched.
export function SplitSideModal({
  track,
  onClose,
  onSplit,
}: {
  track: TrackItem
  onClose: () => void
  onSplit: (paths: string[]) => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const { inputPath } = track
  const { data: wave } = useWaveform(inputPath, true)
  // Not kept once the window closes: a side is split once, and its levels are thousands.
  const { data: levels, isPending: loading } = useQuery({
    ...cancellableAnalysisOptions('sideLevels', inputPath, () => window.api.sideLevels(inputPath)),
    gcTime: 0,
  })

  const proposed = useMemo(
    () => (levels ? splitInto(levels, NO_CUTS, suggestedCount(levels)) : NO_CUTS),
    [levels],
  )
  const [changed, setChanged] = useState<SideSplit | null>(null)
  const split = changed ?? proposed
  const { cuts } = split
  const lengthSec = levels ? sideLength(levels) : (wave?.durationSec ?? track.duration ?? 0)
  const tracks = useMemo(
    () => (levels ? trackRanges(levels, cuts) : [{ startSec: 0, endSec: lengthSec }]),
    [levels, cuts, lengthSec],
  )
  const stretches = useMemo(
    () => (levels ? leftOut(tracks, lengthSec) : []),
    [levels, tracks, lengthSec],
  )
  const most = levels ? mostTracks(levels) : 1
  // Kept as a second, so the lane stays by the same music when the number changes.
  const [lookingAt, setLookingAt] = useState(0)
  const selected = nearestCut(cuts, lookingAt)

  const [writing, setWriting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const until = useRef(0)
  const audition: CueAudition = useCueAudition(inputPath, true, (ms) => {
    if (ms >= until.current) audition.pause()
  })
  const [heard, setHeard] = useState<number | 'cut' | null>(null)
  const sounding = audition.playing ? heard : null
  function hear(what: number | 'cut', { startSec, endSec }: Stretch): void {
    audition.pause()
    if (sounding === what) return
    until.current = endSec * 1000
    setHeard(what)
    audition.toggle(startSec * 1000)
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
  function count(tracksWanted: number): void {
    if (levels) change(splitInto(levels, split, tracksWanted))
  }
  function move(index: number, sec: number): void {
    if (!levels) return
    const next = moveCut(levels, split, index, sec)
    setLookingAt(next.cuts[index].sec)
    if (next !== split) change(next)
  }

  function close(): void {
    if (writing) return
    audition.stop()
    onClose()
  }
  async function write(): Promise<void> {
    if (writing) return
    // Its hold on the file goes too.
    audition.stop()
    setError(null)
    setWriting(true)
    try {
      const pieces = tracks.map((range, i) => ({ name: position(i), ...range }))
      // Still writing for the window as it leaves, or its button would flash back.
      onSplit(await window.api.splitSide(inputPath, pieces))
    } catch (e) {
      setWriting(false)
      const cancelled =
        e instanceof Error && errorKeyOf(cleanIpcError(e.message)) === 'conversionCancelled'
      if (!cancelled) setError(mainErrorMessage(e, tr, tr('editor.processError')))
    }
  }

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
      close()
      return
    }
    if (e.key !== ' ' || pressesOnSpace(document.activeElement)) return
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

  const label = loading ? tr('splitSide.title') : tr('splitSide.split', { count: tracks.length })
  const reason = loading
    ? null
    : !levels
      ? tr('splitSide.unread')
      : most === 1
        ? tr('splitSide.noGaps')
        : null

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
        title={tr('splitSide.title')}
        below={<p className="h-7 truncate text-sm leading-7 text-fg-dim">{baseName(inputPath)}</p>}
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
          selected={selected}
          onSelect={(i) => setLookingAt(cuts[i].sec)}
          onMove={move}
          playing={sounding === 'cut'}
          waiting={audition.loading}
          onPlay={hearCut}
        />
        <div className="mt-2 flex h-12 shrink-0 items-center gap-2.5 border-b border-[var(--color-line)] text-sm">
          <span>{tr('common.trackList')}</span>
          <Step
            testid="split-side-fewer"
            label={tr('splitSide.fewer')}
            off={cuts.length === 0}
            onPress={() => count(tracks.length - 1)}
          >
            <Minus className="h-3.5 w-3.5" aria-hidden="true" />
          </Step>
          <span
            data-testid="split-side-count"
            className="flex w-5 justify-center font-semibold tabular-nums"
          >
            {loading ? (
              <span className="h-3 w-3 skeleton-sweep rounded bg-[var(--color-panel-2)]" />
            ) : (
              tracks.length
            )}
          </span>
          <Step
            testid="split-side-more"
            label={tr('splitSide.more')}
            off={tracks.length >= most}
            onPress={() => count(tracks.length + 1)}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          </Step>
        </div>
        {loading ? (
          <TracksSkeleton />
        ) : (
          <Tracks
            tracks={tracks}
            noGapBefore={(i) => i > 0 && !cuts[i - 1].gap}
            playing={typeof sounding === 'number' ? sounding : null}
            waiting={audition.loading}
            onPlay={(i) => hear(i, tracks[i])}
          />
        )}
      </div>
      <div className="mt-auto flex shrink-0 items-center gap-2 pt-4">
        <p
          data-testid="split-side-reason"
          role={error ? 'alert' : undefined}
          className={`min-w-0 flex-1 text-xs ${error ? 'text-danger' : 'text-fg-dim'}`}
        >
          {error ?? reason}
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
          disabled={!levels || tracks.length < 2 || tracks.some((t) => seconds(t) < MIN_TRACK_SEC)}
          onClick={() => void write()}
          className={`${PRIMARY_BUTTON} grid justify-items-center tabular-nums`}
        >
          {/* As wide as its longest words, so neither the number nor the wait moves Cancel. */}
          {[tr('splitSide.title'), tr('splitSide.split', { count: 10 })].map((words) => (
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
