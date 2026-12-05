import { ChevronLeft, ChevronRight, Lock, LockOpen } from 'lucide-react'
import type React from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { keyIn } from '../../../shared/camelot'
import { HOT_KINDS } from '../../../shared/cueRules'
import { hotCueColor, PAD_LETTER_COLOR } from '../../../shared/rekordboxCueColors'
import type { CollectionTrack } from '../../../shared/types'
import type { MixDecks as Decks, MixDeckControls, RunUpBars } from '../hooks/useMixDecks'
import { useCueWaveDetail, useCueWaveFine, useTrackCues } from '../hooks/useTrackCues'
import { detailSourceOf } from '../lib/cueDetail'
import {
  cueClock,
  DEFAULT_ZOOM_BARS,
  detailWindow,
  type Playhead,
  playheadStore,
  zoomStep,
} from '../lib/cuePlayhead'
import { cueProgramOf } from '../lib/cuePrograms'
import { formatFixed } from '../lib/numberFormat'
import { cueLetter } from '../lib/rowCues'
import { useAppSettings } from '../lib/settingsContext'
import { CuePlayButton, DeckDivider } from './CueDeck'
import { AtHead } from './CuesSection'
import { CueWave, type WaveCue } from './CueWave'
import { CueWaveDetail, CueZoom } from './CueWaveDetail'
import { PILL_TEXT } from './ListRow'
import { SegmentedControl } from './SegmentedControl'
import { MatchingIcon } from './SourceIcons'
import { Tooltip } from './Tooltip'
import { WaveformSkeleton } from './WaveformSkeleton'

// The cue editor's full-screen wave at its smallest; the two waves share what the window
// has left above that.
const DETAIL_MIN_HEIGHT = '160px'
// After a jump or a seek the deck lands once its file has answered; the playhead keeps
// reading it this long, then stops so an idle mix keeps no frame loop awake.
const SETTLE_MS = 500
const RUN_UPS = ['32', '16', '8'] as const
const atMs = (ms: number): number => ms

const STEP =
  'press flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-fg-faint transition-colors hover:bg-[var(--color-line-strong)] hover:text-fg aria-disabled:pointer-events-none aria-disabled:opacity-40'
const TOGGLE =
  'press relative flex h-7 shrink-0 items-center justify-center rounded-md bg-[var(--color-panel-2)] text-xs font-semibold text-fg-muted transition-colors hover:bg-[var(--color-hover)] hover:text-fg aria-pressed:bg-[var(--color-accent-soft)] aria-pressed:text-[var(--color-accent)] motion-reduce:transition-none'
const BADGE = {
  A: 'bg-[var(--color-accent)]',
  B: 'bg-[var(--color-warn)]',
} as const

// The cue editor's playhead store, fed from the deck's own clock: every frame while it
// plays, and for a moment after it is moved, so only what reads it draws again.
function useDeckHead(deck: MixDeckControls): { head: Playhead; wake: () => void } {
  const [head] = useState(() => playheadStore(0))
  const latest = useRef(deck)
  latest.current = deck
  const frame = useRef<number | null>(null)
  const until = useRef(0)
  const wake = useCallback(() => {
    until.current = performance.now() + SETTLE_MS
    if (frame.current !== null) return
    const tick = (): void => {
      const ms = latest.current.position()
      if (ms !== head.get()) head.set(ms)
      frame.current =
        latest.current.playing || performance.now() < until.current
          ? requestAnimationFrame(tick)
          : null
    }
    frame.current = requestAnimationFrame(tick)
  }, [head])
  // biome-ignore lint/correctness/useExhaustiveDependencies: the deck starting, stopping or taking another track is what moves its playhead without a press here.
  useEffect(() => wake(), [wake, deck.playing, deck.track?.contentId, deck.durationMs])
  useEffect(
    () => () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current)
      frame.current = null
    },
    [],
  )
  return { head, wake }
}

function Deck({
  letter,
  deck,
  track,
  zoom,
  onZoom,
  controls,
}: {
  letter: 'A' | 'B'
  deck: MixDeckControls
  track: CollectionTrack | undefined
  zoom: number
  onZoom: (dir: 'in' | 'out') => void
  controls?: React.ReactNode
}): React.JSX.Element {
  const { t: tr, i18n } = useTranslation()
  const { keyNotation } = useAppSettings()
  const { head, wake } = useDeckHead(deck)
  const contentId = track?.contentId
  const loaded = deck.durationMs > 0
  const { data: read } = useTrackCues(contentId)
  const { data: words } = useCueWaveDetail(contentId ?? '', contentId !== undefined)
  const fine = useCueWaveFine(contentId ?? '', contentId !== undefined && loaded, true)
  const loading =
    track !== undefined && !loaded && (read === undefined || (read?.durationMs ?? 0) > 0)
  const analysed = loaded && deck.grid.length > 0
  const wave = read?.wave ?? null
  const source = detailSourceOf({ fine, words, wave, durationMs: deck.durationMs })
  const beats = useMemo(() => deck.grid.map((b) => b.ms), [deck.grid])
  const fixedColour = contentId === undefined ? null : cueProgramOf(contentId).fixedColour
  const cues: WaveCue[] = useMemo(
    () =>
      deck.cues.map((c) => ({
        key: c.id,
        ms: c.ms,
        kind: c.kind,
        color: fixedColour !== null && c.kind !== 0 ? fixedColour : c.color,
        pending: false,
      })),
    [deck.cues, fixedColour],
  )
  const moved =
    (fn: () => void): (() => void) =>
    () => {
      fn()
      wake()
    }
  const seek = (ms: number): void => {
    deck.seek(ms)
    head.set(ms)
    wake()
  }
  const bpm = deck.bpm ? deck.bpm * deck.rate : undefined
  const pitch = (deck.rate - 1) * 100
  const off = !loaded
  return (
    <section
      data-testid={`mix-deck-${letter.toLowerCase()}`}
      aria-label={tr('editor.matchingMixDeck', { letter })}
      className="flex min-h-0 min-w-0 flex-1 flex-col gap-2"
    >
      <div className="flex h-8 shrink-0 items-center gap-3">
        <span
          aria-hidden="true"
          className={`flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-md text-xs font-semibold text-[var(--color-on-accent)] ${BADGE[letter]} ${track ? '' : 'opacity-40'}`}
        >
          {letter}
        </span>
        {track ? (
          <div className="flex min-w-0 items-baseline gap-2">
            <span className="truncate text-base font-semibold text-fg">{track.title}</span>
            <span className="truncate text-xs text-fg-dim">{track.artist}</span>
          </div>
        ) : (
          <span data-testid="mix-deck-empty" className="min-w-0 truncate text-xs text-fg-faint">
            {tr('editor.matchingMixEmpty')}
          </span>
        )}
        <span className="flex-1" />
        <span className="flex w-[5.5rem] shrink-0 justify-end">
          {track?.key && (
            <span
              className={`max-w-full truncate rounded px-[5px] text-fg-dim ring-1 ring-[var(--color-line-strong)] ring-inset ${PILL_TEXT}`}
            >
              {keyIn(track.key, keyNotation)}
            </span>
          )}
        </span>
        <span
          style={{ textAlign: 'right' }}
          className="grid shrink-0 text-sm font-semibold tabular-nums text-fg"
        >
          <span
            data-testid="mix-bpm-sizer"
            aria-hidden="true"
            className="invisible col-start-1 row-start-1"
          >
            {formatFixed(888.88, 2, i18n.language)}
          </span>
          {bpm !== undefined && (
            <span data-testid="mix-bpm" className="col-start-1 row-start-1">
              {formatFixed(bpm, 2, i18n.language)}
            </span>
          )}
        </span>
        <span
          data-testid="mix-pitch-slot"
          className="-ml-1.5 grid shrink-0 text-xs tabular-nums text-fg-dim"
        >
          <span
            data-testid="mix-pitch-sizer"
            aria-hidden="true"
            className="invisible col-start-1 row-start-1"
          >
            {tr('editor.matchingMixPitch', { pitch: `+${formatFixed(88.88, 2, i18n.language)}` })}
          </span>
          {bpm !== undefined && Math.abs(pitch) >= 0.005 && (
            <span data-testid="mix-pitch" className="col-start-1 row-start-1">
              {tr('editor.matchingMixPitch', {
                pitch: `${pitch > 0 ? '+' : '−'}${formatFixed(Math.abs(pitch), 2, i18n.language)}`,
              })}
            </span>
          )}
        </span>
        {controls}
      </div>
      <div className="relative h-11 shrink-0 overflow-hidden rounded-md bg-[var(--color-panel-2)]">
        {analysed ? (
          <CueWave
            wave={wave}
            grid={deck.grid}
            durationMs={deck.durationMs}
            cues={cues}
            detail={words}
            head={head}
            viewOf={(ms) => detailWindow(beats, ms, zoom)}
            onSeek={seek}
            onSelect={(key) => {
              const at = cues.find((c) => c.key === key)
              if (at) seek(at.ms)
            }}
          />
        ) : (
          loading && <WaveformSkeleton testid="mix-skeleton-overview" />
        )}
      </div>
      <div
        data-testid="mix-detail-slot"
        style={{ minHeight: DETAIL_MIN_HEIGHT }}
        className={`relative flex flex-1 flex-col overflow-hidden ${
          track ? '' : 'rounded-md border border-dashed border-[var(--color-line-strong)]'
        }`}
      >
        {analysed ? (
          <AtHead head={head} of={atMs}>
            {(playheadMs) => (
              <CueWaveDetail
                source={source}
                grid={deck.grid}
                cues={cues}
                selected={null}
                playheadMs={playheadMs}
                playing={deck.playing}
                bars={zoom}
                quantize="beat"
                onScrub={seek}
                onZoom={onZoom}
              />
            )}
          </AtHead>
        ) : loading ? (
          <WaveformSkeleton testid="mix-skeleton-detail" />
        ) : (
          loaded && (
            <p className="m-auto text-xs text-[var(--color-fg-faint)]">
              {tr('cueWave.notAnalysed')}
            </p>
          )
        )}
      </div>
      <div className="mt-1 flex shrink-0 items-center gap-x-1">
        <button
          type="button"
          data-testid="mix-cue"
          aria-label={tr('editor.matchingMixCue')}
          aria-disabled={off || undefined}
          onClick={off ? undefined : moved(deck.cue)}
          className="press relative flex h-7 items-center rounded-md border border-[var(--color-line)] bg-[var(--color-panel-2)] px-2 text-xs font-medium text-fg hover:bg-[var(--color-hover)] aria-disabled:pointer-events-none aria-disabled:opacity-40"
        >
          <Tooltip label={tr('editor.matchingMixCue')} />
          CUE
        </button>
        <DeckDivider />
        <div className="flex shrink-0 items-center gap-1">
          {HOT_KINDS.map((kind, index) => {
            const hot = cues.find((c) => c.kind === kind)
            const letter = cueLetter(kind)
            return (
              <button
                key={kind}
                type="button"
                data-testid={`mix-pad-${letter}`}
                data-set={hot ? 'true' : 'false'}
                aria-label={tr('editor.cues.selectedHot', { letter })}
                disabled={!hot}
                onClick={moved(() => deck.jumpHot(index))}
                style={
                  hot
                    ? { backgroundColor: hotCueColor(hot.color), color: PAD_LETTER_COLOR }
                    : undefined
                }
                className={`press flex h-7 w-7 shrink-0 items-center justify-center rounded-[7px] text-xs font-semibold ${
                  hot ? '' : 'border border-dashed border-[var(--color-line-strong)] text-fg-faint'
                }`}
              >
                {letter}
              </button>
            )
          })}
        </div>
        <DeckDivider />
        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            data-testid="mix-call-prev"
            aria-label={tr('editor.cues.memoryPrev')}
            aria-disabled={off || undefined}
            onClick={off ? undefined : moved(() => deck.jumpCall(-1))}
            className={STEP}
          >
            <Tooltip label={tr('editor.cues.memoryPrev')} />
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </button>
          <span aria-hidden="true" className="px-1 text-xs font-medium text-fg-dim">
            {tr('editor.cues.selectedCall')}
          </span>
          <button
            type="button"
            data-testid="mix-call-next"
            aria-label={tr('editor.cues.memoryNext')}
            aria-disabled={off || undefined}
            onClick={off ? undefined : moved(() => deck.jumpCall(1))}
            className={STEP}
          >
            <Tooltip label={tr('editor.cues.memoryNext')} />
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        <span className="flex-1" />
        {loaded && (
          <AtHead head={head} of={atMs}>
            {(playheadMs) => (
              <span
                data-testid="mix-remaining"
                style={{ display: 'inline-block', minWidth: '7ch', textAlign: 'right' }}
                className="shrink-0 text-sm font-semibold tabular-nums text-fg"
              >
                −{cueClock(deck.durationMs - playheadMs)}
              </span>
            )}
          </AtHead>
        )}
      </div>
    </section>
  )
}

// The mix the Matching section opens full screen: two decks the way a DJ has them on a
// pair of CDJs, each drawn with the cue editor's own waves, cues and CALLs and moved on
// its own, the editor track on A and the candidate on B.
export function MixDecks({
  seed,
  candidate,
  mix,
  onMatch,
}: {
  seed: CollectionTrack
  candidate: CollectionTrack | undefined
  mix: Decks
  onMatch: (track: CollectionTrack) => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  // Both decks show the same number of bars: with sync B's bars last as long as A's, so
  // their beats stand one above the other.
  const [zoom, setZoom] = useState<number>(DEFAULT_ZOOM_BARS)
  const onZoom = (dir: 'in' | 'out') => setZoom((z) => zoomStep(z, dir))
  const load = useRef(mix.load)
  load.current = mix.load
  const candidateId = candidate?.contentId
  // biome-ignore lint/correctness/useExhaustiveDependencies: loading follows the candidate the section offers, not each render of the mix.
  useEffect(() => load.current(candidate), [candidateId])
  const trackB = mix.b.track ?? candidate
  return (
    <div data-testid="mix-decks" className="flex min-w-0 flex-col gap-5 self-stretch">
      <Deck
        letter="A"
        deck={mix.a}
        track={mix.a.track ?? seed}
        zoom={zoom}
        onZoom={onZoom}
        controls={
          // A is the master and has neither, but holds their room so its key and tempo stand
          // right above B's.
          <span
            data-testid="mix-sync-placeholder"
            aria-hidden="true"
            className="invisible flex shrink-0 items-center gap-3"
          >
            <span className={`${TOGGLE} px-2`}>SYNC</span>
            <span className={`${TOGGLE} w-7`}>
              <Lock className="h-3.5 w-3.5" />
            </span>
          </span>
        }
      />
      <Deck
        letter="B"
        deck={mix.b}
        track={trackB}
        zoom={zoom}
        onZoom={onZoom}
        controls={
          <>
            <button
              type="button"
              data-testid="mix-sync"
              aria-pressed={mix.sync}
              aria-label={tr('editor.matchingMixSync')}
              onClick={() => mix.setSync(!mix.sync)}
              className={`${TOGGLE} px-2`}
            >
              <Tooltip label={tr('editor.matchingMixSync')} />
              SYNC
            </button>
            <button
              type="button"
              data-testid="mix-key-lock"
              aria-pressed={mix.keyLock}
              aria-label={tr('editor.matchingMixKeyLock')}
              onClick={() => mix.setKeyLock(!mix.keyLock)}
              className={`${TOGGLE} w-7`}
            >
              <Tooltip label={tr('editor.matchingMixKeyLock')} />
              {mix.keyLock ? (
                <Lock className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <LockOpen className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>
          </>
        }
      />
      <div
        data-testid="mix-bar"
        className="flex shrink-0 items-center gap-x-2 border-t border-[var(--color-line)] pt-4"
      >
        <CuePlayButton
          playing={mix.playing}
          loading={false}
          disabled={!mix.a.track}
          onClick={mix.toggle}
          className="h-7 w-7 transition-colors hover:bg-[var(--color-line-strong)]"
        />
        <button
          type="button"
          data-testid="mix-quantize"
          aria-pressed={mix.quantize}
          onClick={() => mix.setQuantize(!mix.quantize)}
          className={`${TOGGLE} px-2.5`}
        >
          {tr('editor.cues.quantize')}
        </button>
        <CueZoom row bars={zoom} onZoom={onZoom} onReset={() => setZoom(DEFAULT_ZOOM_BARS)} />
        <DeckDivider />
        <SegmentedControl
          testidPrefix="mix-run-up"
          dense
          label={tr('editor.matchingMixRunUp')}
          options={RUN_UPS}
          value={String(mix.bars) as (typeof RUN_UPS)[number]}
          onChange={(bars) => mix.setBars(Number(bars) as RunUpBars)}
          labelFor={(bars) => `−${bars}`}
        />
        <span className="flex-1" />
        <label className="flex shrink-0 items-center gap-2.5">
          <span aria-hidden="true" className="text-xs font-semibold text-[var(--color-accent)]">
            A
          </span>
          <input
            type="range"
            data-testid="mix-fader"
            min={0}
            max={100}
            value={Math.round(mix.fade * 100)}
            aria-label={tr('editor.matchingMixFader')}
            onChange={(e) => mix.setFade(Number(e.target.value) / 100)}
            className="player-volume-range h-1 w-40 cursor-pointer"
          />
          <span aria-hidden="true" className="text-xs font-semibold text-[var(--color-warn)]">
            B
          </span>
        </label>
        <DeckDivider />
        <button
          type="button"
          data-testid="mix-match"
          aria-disabled={!trackB || undefined}
          aria-label={tr('trackList.context.matching')}
          onClick={() => trackB && onMatch(trackB)}
          className="press relative flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[var(--color-accent)]/60 text-[var(--color-accent)] transition-colors hover:bg-[var(--color-accent)] hover:text-[var(--color-on-accent)] aria-disabled:pointer-events-none aria-disabled:opacity-40 motion-reduce:transition-none"
        >
          <MatchingIcon size={14} />
          <Tooltip label={tr('trackList.context.matching')} />
        </button>
      </div>
    </div>
  )
}
