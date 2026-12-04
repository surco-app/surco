import { ChevronLeft, ChevronRight, Lock, LockOpen, Pause, Play } from 'lucide-react'
import type React from 'react'
import { useEffect, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { keyIn } from '../../../shared/camelot'
import type { CollectionTrack } from '../../../shared/types'
import type { MixDecks, RunUpBars } from '../hooks/useMixDecks'
import { useWaveform } from '../hooks/useWaveform'
import { useAppSettings } from '../lib/settingsContext'
import { PILL_TEXT } from './ListRow'
import { MatchingIcon } from './SourceIcons'
import { Tooltip } from './Tooltip'

const COLUMNS = 240
// The wave shows the run-up the DJ can pick at most, and a little of what follows the drop:
// enough to hear whether the two hold together once they break.
const BARS_BEFORE = 32
const BARS_AFTER = 16
const RUN_UPS: RunUpBars[] = [32, 16, 8]

const barSec = (bpm: number | undefined) => (4 * 60) / (bpm || 128)

function heights(
  peaks: readonly number[] | undefined,
  durationSec: number,
  drop: number | undefined,
  seconds: (column: number) => number,
): number[] {
  if (!peaks?.length || drop === undefined || durationSec <= 0) return []
  return Array.from({ length: COLUMNS }, (_, i) => {
    const t = seconds(i)
    if (t < 0 || t > durationSec) return 0
    return peaks[Math.min(peaks.length - 1, Math.floor((t / durationSec) * peaks.length))] ?? 0
  })
}

function Wave({
  path,
  drop,
  seconds,
  tone,
  testid,
}: {
  path: string
  drop: number | undefined
  seconds: (column: number) => number
  tone: string
  testid: string
}): React.JSX.Element {
  const { data } = useWaveform(path, true)
  const columns = useMemo(
    () => heights(data?.peaks, data?.durationSec ?? 0, drop, seconds),
    [data, drop, seconds],
  )
  return (
    <div
      data-testid={testid}
      className="flex h-[150px] items-center gap-px rounded-[10px] bg-[var(--color-field)] px-0.5"
    >
      {columns.map((h, i) => (
        <span
          // biome-ignore lint/suspicious/noArrayIndexKey: a column is its place on the time axis
          key={i}
          className={`min-h-px flex-1 rounded-[1px] ${tone}`}
          style={{ height: `${Math.max(1, h * 96)}%` }}
        />
      ))}
    </div>
  )
}

function DeckTitle({
  letter,
  track,
  tempo,
  drops,
  index,
  onStep,
  letterTone,
}: {
  letter: string
  track: CollectionTrack
  tempo: string
  drops: number
  index: number
  onStep: (step: number) => void
  letterTone: string
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const { keyNotation } = useAppSettings()
  return (
    <div className="flex items-center gap-3">
      <span
        aria-hidden="true"
        className={`flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-md text-xs font-semibold ${letterTone}`}
      >
        {letter}
      </span>
      <span className="min-w-0 truncate text-base font-semibold text-fg">{track.title}</span>
      <span className="min-w-0 truncate text-sm text-fg-dim">{track.artist}</span>
      <span className="flex-1" />
      {track.key && (
        <span
          className={`shrink-0 rounded px-[5px] text-fg-dim ring-1 ring-[var(--color-line-strong)] ring-inset ${PILL_TEXT}`}
        >
          {keyIn(track.key, keyNotation)}
        </span>
      )}
      <span className="shrink-0 text-sm tabular-nums text-fg-dim">{tempo}</span>
      {drops > 1 && (
        <span className="flex shrink-0 items-center gap-0.5 rounded-lg bg-[var(--color-field)] p-0.5">
          <button
            type="button"
            data-testid={`mix-drop-prev-${letter}`}
            aria-label={tr('editor.cues.memoryPrev')}
            aria-disabled={index === 0 || undefined}
            onClick={() => onStep(-1)}
            className="press relative flex h-6 w-6 items-center justify-center rounded-md text-fg-dim hover:text-fg aria-disabled:opacity-40"
          >
            <ChevronLeft size={14} aria-hidden="true" />
            <Tooltip label={tr('editor.cues.memoryPrev')} />
          </button>
          <span className="px-1 text-xs tabular-nums text-fg">
            {index + 1}/{drops}
          </span>
          <button
            type="button"
            data-testid={`mix-drop-next-${letter}`}
            aria-label={tr('editor.cues.memoryNext')}
            aria-disabled={index === drops - 1 || undefined}
            onClick={() => onStep(1)}
            className="press relative flex h-6 w-6 items-center justify-center rounded-md text-fg-dim hover:text-fg aria-disabled:opacity-40"
          >
            <ChevronRight size={14} aria-hidden="true" />
            <Tooltip label={tr('editor.cues.memoryNext')} />
          </button>
        </span>
      )}
    </div>
  )
}

// The mix the Matching section opens full screen: the editor track and the candidate,
// each drawn around its drop, so the line the two break on is one line on screen.
export function MixDeck({
  seed,
  candidate,
  mix,
  onMatch,
}: {
  seed: CollectionTrack
  candidate: CollectionTrack | undefined
  mix: MixDecks
  onMatch: (track: CollectionTrack) => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const playing = candidate !== undefined && mix.playingId === candidate.contentId
  const rate = seed.bpm && candidate?.bpm ? seed.bpm / candidate.bpm : 1
  const before = BARS_BEFORE * barSec(seed.bpm)
  const span = (BARS_BEFORE + BARS_AFTER) * barSec(seed.bpm)
  const msA = mix.a.drops[mix.dropIndex.a]
  const msB = mix.b.drops[mix.dropIndex.b]
  const dropA = msA === undefined ? undefined : msA / 1000
  const dropB = msB === undefined ? undefined : msB / 1000
  const secondsA = useMemo(
    () => (i: number) => (dropA ?? 0) - before + (i / COLUMNS) * span,
    [dropA, before, span],
  )
  const secondsB = useMemo(
    () => (i: number) => (dropB ?? 0) + (secondsA(i) - (dropA ?? 0)) * rate,
    [dropB, dropA, rate, secondsA],
  )
  const head = useRef<HTMLDivElement>(null)
  const count = useRef<HTMLSpanElement>(null)
  // The playhead moves every frame; drawn through refs, the deck does not render 60 times a
  // second for it.
  useEffect(() => {
    if (!playing) return
    let frame = 0
    const draw = (): void => {
      const until = dropA === undefined ? null : dropA - mix.a.position() / 1000
      if (head.current && count.current && until !== null) {
        const x = Math.min(1, Math.max(0, (before - until) / span))
        head.current.style.left = `${x * 100}%`
        const bars = Math.ceil(until / barSec(seed.bpm))
        count.current.textContent = bars > 0 ? `−${bars}` : ''
      }
      frame = requestAnimationFrame(draw)
    }
    frame = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(frame)
  }, [playing, mix, dropA, before, span, seed.bpm])
  const dropLeft = `${(before / span) * 100}%`
  return (
    <div data-testid="mix-deck" className="flex min-w-0 flex-col gap-5">
      <DeckTitle
        letter="A"
        track={seed}
        tempo={seed.bpm ? seed.bpm.toFixed(1) : ''}
        drops={mix.a.drops.length}
        index={mix.dropIndex.a}
        onStep={(step) => mix.stepDrop('a', step)}
        letterTone="bg-[var(--color-accent)] text-[var(--color-on-accent)]"
      />
      <div className="relative flex flex-col gap-2.5">
        {seed.path && (
          <Wave
            path={seed.path}
            drop={dropA}
            seconds={secondsA}
            tone="bg-[var(--color-accent)]"
            testid="mix-wave-a"
          />
        )}
        {candidate?.path ? (
          <Wave
            path={candidate.path}
            drop={dropB}
            seconds={secondsB}
            tone="bg-[var(--color-warn)]"
            testid="mix-wave-b"
          />
        ) : (
          <div className="h-[150px] rounded-[10px] border border-dashed border-[var(--color-line-strong)]" />
        )}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-1.5 -bottom-1.5 w-0.5 rounded-sm bg-fg"
          style={{ left: dropLeft }}
        />
        <div
          ref={head}
          aria-hidden="true"
          hidden={!playing}
          className="pointer-events-none absolute -top-1.5 -bottom-1.5 w-0.5 bg-[var(--color-warn)]"
          style={{ left: '0%' }}
        >
          <span
            ref={count}
            className="absolute -bottom-7 left-1/2 -translate-x-1/2 text-sm font-semibold tabular-nums text-[var(--color-warn)]"
          />
        </div>
      </div>
      {candidate ? (
        <DeckTitle
          letter="B"
          track={candidate}
          tempo={
            candidate.bpm && seed.bpm
              ? `${Math.round(candidate.bpm)} → ${seed.bpm.toFixed(1)}`
              : candidate.bpm
                ? String(Math.round(candidate.bpm))
                : ''
          }
          drops={mix.b.drops.length}
          index={mix.dropIndex.b}
          onStep={(step) => mix.stepDrop('b', step)}
          letterTone="bg-[var(--color-warn)] text-[var(--color-on-accent)]"
        />
      ) : (
        <div className="h-[22px]" />
      )}
      <div className="mt-4 flex flex-wrap items-center gap-7 rounded-[14px] bg-[var(--color-field)] px-5 py-4">
        <button
          type="button"
          data-testid="mix-play"
          aria-disabled={!candidate || undefined}
          aria-label={tr(playing ? 'editor.matchingMixStop' : 'editor.matchingMix')}
          onClick={() => candidate && mix.mix(candidate)}
          className="press relative flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-fg text-[var(--color-panel)] aria-disabled:opacity-40"
        >
          {playing ? (
            <Pause size={18} fill="currentColor" aria-hidden="true" />
          ) : (
            <Play size={18} fill="currentColor" aria-hidden="true" />
          )}
        </button>
        <div
          role="radiogroup"
          aria-label={tr('editor.matchingMixRunUp')}
          className="flex gap-0.5 rounded-lg bg-[var(--color-hover)] p-0.5"
        >
          {RUN_UPS.map((bars) => (
            // biome-ignore lint/a11y/useSemanticElements: a segmented control, as Cuantizar in the cue bar
            <button
              key={bars}
              type="button"
              role="radio"
              aria-checked={mix.bars === bars}
              data-testid={`mix-run-up-${bars}`}
              onClick={() => mix.setBars(bars)}
              className="press h-[26px] rounded-md px-3 text-xs tabular-nums text-fg-dim aria-checked:bg-[var(--color-line-strong)] aria-checked:text-fg"
            >
              −{bars}
            </button>
          ))}
        </div>
        <label className="flex min-w-[220px] flex-1 items-center gap-2.5">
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
            className="flex-1 accent-[var(--color-fg)]"
          />
          <span aria-hidden="true" className="text-xs font-semibold text-[var(--color-warn)]">
            B
          </span>
        </label>
        <button
          type="button"
          data-testid="mix-key-lock"
          aria-pressed={mix.keyLock}
          aria-label={tr('editor.matchingMixKeyLock')}
          onClick={() => mix.setKeyLock(!mix.keyLock)}
          className="press relative flex h-9 w-9 items-center justify-center rounded-lg text-fg-dim hover:bg-[var(--color-hover)] aria-pressed:text-[var(--color-accent)]"
        >
          {mix.keyLock ? (
            <Lock size={15} aria-hidden="true" />
          ) : (
            <LockOpen size={15} aria-hidden="true" />
          )}
          <Tooltip label={tr('editor.matchingMixKeyLock')} />
        </button>
        <button
          type="button"
          data-testid="mix-match"
          aria-disabled={!candidate || undefined}
          aria-label={tr('trackList.context.matching')}
          onClick={() => candidate && onMatch(candidate)}
          className="press relative flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--color-accent)]/60 text-[var(--color-accent)] hover:bg-[var(--color-accent)] hover:text-[var(--color-on-accent)] aria-disabled:opacity-40"
        >
          <MatchingIcon size={15} />
          <Tooltip label={tr('trackList.context.matching')} />
        </button>
      </div>
    </div>
  )
}
