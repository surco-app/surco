import {
  AudioLines,
  CircleAlert,
  Crosshair,
  Infinity as InfinityIcon,
  LoaderCircle,
  Pause,
  Play,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react'
import type React from 'react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { UNPLAYABLE_SAYS, type Unplayable } from '../hooks/usePlayer'
import { formatTime } from '../lib/duration'
import { panelDurationMs, prefersReducedMotion } from '../lib/motion'
import type { TrackItem } from '../types'
import { MarqueeText } from './MarqueeText'
import { Tooltip } from './Tooltip'
import { Waveform } from './Waveform'

// The seek bar's arrow step matches the global seek-back/seek-forward commands, so the
// arrows mean the same jump with or without the bar focused; Shift is the coarse step,
// as on the trim and click-repair scrubbers.
const SEEK_STEP_SEC = 5
const SEEK_COARSE_STEP_SEC = 30

const PLAYER_GAPS_PX = 16
const TWEEN_FALLBACK_MARGIN_MS = 50

// Owns the playback clock by subscribing straight to the shared <audio> element,
// so the ~4Hz timeupdate stream re-renders only this card — not App, the editor
// and the whole track list, as it did when currentTime lived in App state.
export function LivePlayer({
  track,
  audioRef,
  onPlayPause,
  onScrub,
  continuous,
  onToggleContinuous,
  showWaveform,
  onToggleWaveform,
  onReveal,
  onClose,
  unplayable = null,
  leaving = false,
}: {
  track: TrackItem
  audioRef: React.RefObject<HTMLAudioElement | null>
  // Play/Pause lives in usePlayer, which knows a track at rest has to be loaded again.
  onPlayPause: () => void
  // Lives in usePlayer too: at rest the element ignores a seek and has to be loaded again.
  onScrub: (seconds: number) => void
  continuous: boolean
  onToggleContinuous: () => void
  showWaveform: boolean
  onToggleWaveform: () => void
  onReveal: () => void
  onClose: () => void
  // Said on the card: nothing Surco tried plays the track.
  unplayable?: Unplayable | null
  leaving?: boolean
}): React.JSX.Element {
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [paused, setPaused] = useState(false)
  const [loading, setLoading] = useState(false)
  // Volume rides a slider that is always on screen in the transport row; a slider rather
  // than wheel-over-the-card so adjusting it never collides with scrolling the track list.
  const [volume, setVolume] = useState(1)

  useEffect(() => {
    const audio = audioRef.current
    if (!audio) return
    // Sync immediately: the track may already be loaded and playing by the time
    // the card mounts, so we can't wait for the next event to show a time.
    const readDuration = (): number => (Number.isFinite(audio.duration) ? audio.duration : 0)
    setCurrentTime(audio.currentTime)
    setDuration(readDuration())
    setPaused(audio.paused)
    // The element keeps its volume across track changes, so reflect the live value
    // rather than assuming full on every reopen.
    setVolume(audio.volume)
    // On network drives the element can spend seconds fetching before sound starts;
    // readyState seeds the state because play() usually fired before this mount.
    setLoading(!audio.paused && audio.readyState < audio.HAVE_FUTURE_DATA)
    const onTime = (): void => setCurrentTime(audio.currentTime)
    const onMeta = (): void => setDuration(readDuration())
    const onPlay = (): void => setPaused(false)
    const onPause = (): void => setPaused(true)
    const onWaiting = (): void => setLoading(true)
    const onReady = (): void => setLoading(false)
    audio.addEventListener('timeupdate', onTime)
    audio.addEventListener('loadedmetadata', onMeta)
    audio.addEventListener('play', onPlay)
    audio.addEventListener('pause', onPause)
    audio.addEventListener('loadstart', onWaiting)
    audio.addEventListener('waiting', onWaiting)
    audio.addEventListener('canplay', onReady)
    audio.addEventListener('playing', onReady)
    return () => {
      audio.removeEventListener('timeupdate', onTime)
      audio.removeEventListener('loadedmetadata', onMeta)
      audio.removeEventListener('play', onPlay)
      audio.removeEventListener('pause', onPause)
      audio.removeEventListener('loadstart', onWaiting)
      audio.removeEventListener('waiting', onWaiting)
      audio.removeEventListener('canplay', onReady)
      audio.removeEventListener('playing', onReady)
    }
  }, [audioRef])

  const clock = useCallback((): number => audioRef.current?.currentTime ?? 0, [audioRef])

  // The slider reports an absolute level; mirror it onto the element, which persists it
  // across tracks, and reflect it live on the slider.
  const onSetVolume = useCallback(
    (value: number): void => {
      const audio = audioRef.current
      if (!audio) return
      const next = Math.min(1, Math.max(0, value))
      audio.volume = next
      setVolume(next)
    },
    [audioRef],
  )

  return (
    <Player
      track={track}
      paused={paused}
      loading={loading}
      currentTime={currentTime}
      duration={duration}
      continuous={continuous}
      volume={volume}
      onToggle={onPlayPause}
      onScrub={onScrub}
      clock={clock}
      onSetVolume={onSetVolume}
      onToggleContinuous={onToggleContinuous}
      showWaveform={showWaveform}
      onToggleWaveform={onToggleWaveform}
      onReveal={onReveal}
      onClose={onClose}
      unplayable={unplayable}
      leaving={leaving}
    />
  )
}

interface PlayerProps {
  track: TrackItem
  paused: boolean
  loading: boolean
  currentTime: number
  duration: number
  continuous: boolean
  volume: number
  onToggle: () => void
  onScrub: (seconds: number) => void
  clock?: () => number
  onSetVolume: (value: number) => void
  onToggleContinuous: () => void
  showWaveform: boolean
  onToggleWaveform: () => void
  onReveal: () => void
  onClose: () => void
  unplayable?: Unplayable | null
  leaving?: boolean
}

// Floats over the bottom of the track column and slides up on open. A small
// waveform spans the strip and seeks to wherever it's clicked or dragged.
export function Player({
  track,
  paused,
  loading,
  currentTime,
  duration,
  continuous,
  volume,
  onToggle,
  onScrub,
  clock,
  onSetVolume,
  onToggleContinuous,
  showWaveform,
  onToggleWaveform,
  onReveal,
  onClose,
  unplayable = null,
  leaving = false,
}: PlayerProps): React.JSX.Element {
  const { t } = useTranslation()
  const sectionRef = useRef<HTMLDivElement>(null)
  const sectionHeightRef = useRef<number | undefined>(undefined)
  const cardRef = useRef<HTMLDivElement>(null)
  const tweeningRef = useRef(false)

  useLayoutEffect(() => {
    const card = cardRef.current
    const column = card?.parentElement
    if (!card || !column || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      if (tweeningRef.current) return
      column.style.setProperty('--player-space', `${card.offsetHeight + PLAYER_GAPS_PX}px`)
    })
    observer.observe(card)
    return () => {
      observer.disconnect()
      column.style.removeProperty('--player-space')
    }
  }, [])

  // The tall waveform strip and the slim transport row are different heights, so flipping
  // the preference would jump the card. Tween the section's height from its last measured
  // value to the new content height; the .player-section class carries the transition so
  // prefers-reduced-motion (index.css) can neutralise it. Clearing height before measuring
  // keeps the target correct when the toggle is spammed mid-animation.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the body reads only refs; showWaveform is the trigger — the height must re-tween exactly when the layout swaps, not on every clock re-render.
  useLayoutEffect(() => {
    const el = sectionRef.current
    if (!el) return
    el.style.height = ''
    const next = el.scrollHeight
    const prev = sectionHeightRef.current
    sectionHeightRef.current = next
    // Reduced motion has .player-section's transition off, so no transitionend would ever
    // release a pinned height: swap in one step instead of tweening.
    if (prev === undefined || prev === next || prefersReducedMotion()) return
    el.style.height = `${prev}px`
    void el.scrollHeight
    const card = cardRef.current
    const column = card?.parentElement
    const reserve = (height: number): void =>
      column?.style.setProperty('--player-space', `${height + PLAYER_GAPS_PX}px`)
    if (card) reserve(card.offsetHeight - prev + next)
    tweeningRef.current = true
    el.style.height = `${next}px`
    const ms = panelDurationMs()
    const settle = (): void => {
      clearTimeout(timer)
      el.style.height = ''
      el.removeEventListener('transitionend', onEnd)
      tweeningRef.current = false
      if (card) reserve(card.offsetHeight)
    }
    const onEnd = (e: TransitionEvent): void => {
      if (e.target === el && e.propertyName === 'height') settle()
    }
    const timer = setTimeout(settle, ms + TWEEN_FALLBACK_MARGIN_MS)
    el.addEventListener('transitionend', onEnd)
    return () => {
      clearTimeout(timer)
      el.removeEventListener('transitionend', onEnd)
      tweeningRef.current = false
    }
  }, [showWaveform])

  function seekFrom(clientX: number, el: HTMLElement): void {
    if (duration <= 0) return
    const rect = el.getBoundingClientRect()
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width))
    onScrub(ratio * duration)
  }

  return (
    <>
      <div
        aria-hidden="true"
        data-leaving={leaving || undefined}
        className="player-fade pointer-events-none absolute inset-x-0 bottom-0 h-[calc(var(--player-space,0px)+1.5rem)] bg-[linear-gradient(to_bottom,transparent,var(--color-ink)_1.5rem)]"
      />
      <div
        ref={cardRef}
        data-testid="player"
        data-toast-lift
        inert={leaving}
        data-leaving={leaving || undefined}
        className="player-card group/player absolute inset-x-2 bottom-2 overflow-hidden rounded-xl border border-[var(--color-line-strong)] bg-[var(--color-panel-2)] shadow-[var(--shadow-float)]"
      >
        {/* Dismissal belongs to the card, so it sits in the card's own top-right corner the
          way any closable panel does — not in the transport, where an exit sat one stray
          click from pause. The title row reserves room for it with padding, so a long name
          runs into the ellipsis rather than under the glyph. */}
        <button
          type="button"
          data-testid="player-close"
          onClick={onClose}
          aria-label={t('player.close')}
          className="press absolute top-1.5 right-1.5 z-10 flex h-6 w-6 items-center justify-center rounded-md text-fg-faint transition-colors hover:bg-[var(--color-line-strong)] hover:text-fg"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>

        {/* The card reads as three stacked bands — identity, wave, transport — and nothing
          shares a line with anything else. Cover plus title and artist here; the wave below;
          the controls on their own row at the foot. Giving the title the full width is the
          whole reason for the split: sharing its line with a control cluster is what clipped
          long remix names into an ellipsis. items-start aligns the cover's top with the title
          (the visual anchor): the bold title carries the weight up top, so centring the square
          cover read as if it had sagged. */}
        <div className="flex items-start gap-2.5 py-2.5 pr-9 pl-3">
          {/* The cover as a 40px vinyl: flat disc with thin groove rings, the art clipped
            into the center label (brand-accent label when the file has no art), a spindle
            dot on top. It spins only while sound is actually playing — paused or buffering
            freezes it in place via animation-play-state, so like a real record it never
            snaps back to 0°. */}
          <span
            data-testid="player-vinyl"
            className="player-vinyl relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full outline outline-1 -outline-offset-1 outline-on-scrim/15"
            style={{ animationPlayState: !paused && !loading ? 'running' : 'paused' }}
          >
            {track.embeddedCover ? (
              <img
                data-testid="player-cover"
                src={track.embeddedCover}
                alt=""
                // Same as the list covers: keep the base64 JPEG decode off the main thread.
                decoding="async"
                className="h-5 w-5 rounded-full object-cover ring-1 ring-scrim/40"
              />
            ) : (
              <span
                data-testid="player-cover-placeholder"
                className="h-5 w-5 rounded-full bg-[var(--color-accent)] ring-1 ring-scrim/40"
              />
            )}
            <span
              aria-hidden="true"
              className="absolute top-1/2 left-1/2 h-[3px] w-[3px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-scrim/80"
            />
          </span>

          <div className="flex min-w-0 flex-1 flex-col">
            <span data-testid="player-title" className="min-w-0">
              <MarqueeText className="font-semibold text-base leading-tight">
                {track.meta.title || track.fileName}
              </MarqueeText>
            </span>

            {/* Artist and clock share the second line: artist names are short enough that the
              line had space going spare, and the right end of it is a fixed home for the
              elapsed time in both layouts. That frees the wave of its last overlay — every
              pixel of it now takes the click that seeks there — and the artist truncates
              rather than pushing the clock, which keeps its own width with tabular digits. */}
            <div
              data-testid="player-identity"
              className="flex min-w-0 items-baseline gap-2 text-fg-dim text-xs leading-tight"
            >
              {unplayable ? (
                // Out of the baseline the clock hangs from: its mark would push the clock down.
                <span
                  data-testid="player-unplayable"
                  className="flex min-w-0 flex-1 items-center gap-1 self-center text-fg"
                >
                  <Tooltip
                    label={`${t(UNPLAYABLE_SAYS[unplayable].title, { title: track.meta.title || track.fileName })}. ${t(UNPLAYABLE_SAYS[unplayable].why)}`}
                  />
                  <CircleAlert className="h-3 w-3 shrink-0 text-danger" aria-hidden="true" />
                  <span className="truncate">{t(UNPLAYABLE_SAYS[unplayable].short)}</span>
                </span>
              ) : (
                <span className="min-w-0 flex-1 truncate">
                  <Tooltip label={track.meta.artist} />
                  {track.meta.artist}
                </span>
              )}
              {/* The clock of a track that never opened counts nothing, and beside it the words were
                cut. One that was sounding keeps it: it tells the DJ where to land past the damage. */}
              {unplayable !== 'unopened' && (
                <span data-testid="player-time" className="shrink-0 text-label tabular-nums">
                  {formatTime(currentTime)} / {formatTime(duration)}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* The waveform runs full-bleed to the card edges (the rounded card clips its
          corners) so the whole width is scrubbable. Auditioning means clicking along the
          wave to jump around the track, so nothing may sit on it at all: the clock was the
          last overlay and now rides the artist line, and volume lives on the transport row.
          Hidden by the toggle, the whole strip is unmounted so its full-file decode never
          runs — the point of the preference. The wrapper clips and animates the height as
          the two layouts swap (see useLayoutEffect). */}
        <div
          ref={sectionRef}
          data-testid="player-section"
          className="player-section overflow-hidden"
        >
          {showWaveform ? (
            <Waveform
              key={track.inputPath}
              inputPath={track.inputPath}
              active
              audioDurationSec={duration}
              playheadSec={currentTime}
              playing={!paused}
              clock={clock}
              onScrub={onScrub}
            />
          ) : (
            // No waveform: one compact line — the progress bar standing in for the wave in the
            // same band, taking the row's whole width now that the clock lives up on the artist
            // line in both layouts. The transport row below is unchanged, so volume and the
            // buttons stay exactly where they were whether the wave is on or off, and the card
            // just loses the wave's height.
            <div className="flex items-center px-3 pt-1.5">
              {/* The visible track is 4px, but the control is taller with a centered bar inside,
                so the clickable target clears the 40px-ish comfort zone — a thin 6px bar was
                fiddly to hit mid-set. A slider, not a button: a button's keyboard click
                arrives at clientX 0 and threw the track back to 0:00, while a slider moves
                by its keys and reads its position out. */}
              <div
                role="slider"
                tabIndex={0}
                data-testid="player-seek"
                aria-label={t('player.seek')}
                aria-valuemin={0}
                aria-valuemax={Math.round(duration)}
                aria-valuenow={Math.round(currentTime)}
                aria-valuetext={t('player.seekValue', {
                  current: formatTime(currentTime),
                  total: formatTime(duration),
                })}
                onPointerDown={(e) => {
                  e.currentTarget.setPointerCapture(e.pointerId)
                  seekFrom(e.clientX, e.currentTarget)
                }}
                onPointerMove={(e) => {
                  if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                    seekFrom(e.clientX, e.currentTarget)
                  }
                }}
                onKeyDown={(e) => {
                  const step = e.shiftKey ? SEEK_COARSE_STEP_SEC : SEEK_STEP_SEC
                  const target =
                    e.key === 'ArrowRight'
                      ? currentTime + step
                      : e.key === 'ArrowLeft'
                        ? currentTime - step
                        : e.key === 'Home'
                          ? 0
                          : e.key === 'End'
                            ? duration
                            : null
                  if (target === null) return
                  e.preventDefault()
                  if (duration > 0) onScrub(Math.min(duration, Math.max(0, target)))
                }}
                className="group/seek relative flex h-4 min-w-0 flex-1 cursor-pointer touch-none items-center"
              >
                <span className="relative h-1 w-full overflow-hidden rounded-full bg-[var(--color-panel)] transition-transform group-hover/seek:scale-y-150">
                  <span
                    className="absolute inset-y-0 left-0 rounded-full bg-[var(--color-accent)]"
                    style={{ width: `${duration > 0 ? (currentTime / duration) * 100 : 0}%` }}
                  />
                </span>
              </div>
            </div>
          )}
        </div>

        {/* The transport on its own row at the foot of the card: volume fixed at the left,
          the buttons ranged right. Neither can cover the title or the wave from here, which
          is the whole point of the split — every earlier attempt put volume on top of
          something the DJ was trying to read or click. */}
        <div className="flex items-center gap-2 px-3 pt-1.5 pb-2">
          <VolumeControl
            volume={volume}
            onSetVolume={onSetVolume}
            label={t('player.volume')}
            muteLabel={t('player.mute')}
            valueText={t('player.volumeValue', { pct: Math.round(volume * 100) })}
          />

          <div className="ml-auto flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              data-testid="player-toggle"
              onClick={onToggle}
              aria-label={paused ? t('player.play') : t('player.pause')}
              aria-busy={!paused && loading}
              className="press flex h-7 w-7 items-center justify-center rounded-md text-fg transition-colors hover:bg-[var(--color-line-strong)]"
            >
              {paused ? (
                // The play triangle is optically left-heavy, so nudge it right to sit centered.
                <Play
                  className="h-3.5 w-3.5 translate-x-px"
                  fill="currentColor"
                  strokeWidth={0}
                  aria-hidden="true"
                />
              ) : loading ? (
                // Streaming from a network drive can take seconds to deliver the first
                // bytes; the spinner shows the click registered and the file is coming.
                <LoaderCircle
                  data-testid="player-loading"
                  className="h-3.5 w-3.5 animate-spin"
                  aria-hidden="true"
                />
              ) : (
                <Pause
                  className="h-3.5 w-3.5"
                  fill="currentColor"
                  strokeWidth={0}
                  aria-hidden="true"
                />
              )}
            </button>

            {/* Hairline marking off the transport from the two settings toggles. */}
            <span aria-hidden="true" className="mx-0.5 h-3.5 w-px bg-[var(--color-line)]" />

            {/* Active toggles wear a soft accent chip, not just an accent icon: with
            the wave and its played half already accent-blue, a lone blue glyph
            disappears among them — the fill is what says "on". The background is
            fully conditional so the two bg utilities never compete. */}
            <button
              type="button"
              data-testid="player-continuous"
              onClick={onToggleContinuous}
              aria-label={t('player.continuous')}
              aria-pressed={continuous}
              className={`press relative flex h-7 w-7 items-center justify-center rounded-md transition-colors ${
                continuous
                  ? 'bg-[var(--color-accent)]/10 text-[var(--color-accent)] hover:bg-[var(--color-accent)]/20'
                  : 'text-fg-faint hover:bg-[var(--color-line-strong)] hover:text-fg'
              }`}
            >
              <InfinityIcon className="h-3.5 w-3.5" aria-hidden="true" />
              <Tooltip label={t('player.continuousHelp')} />
            </button>

            <button
              type="button"
              data-testid="player-waveform"
              onClick={onToggleWaveform}
              aria-label={t('player.waveform')}
              aria-pressed={showWaveform}
              className={`press relative flex h-7 w-7 items-center justify-center rounded-md transition-colors ${
                showWaveform
                  ? 'bg-[var(--color-accent)]/10 text-[var(--color-accent)] hover:bg-[var(--color-accent)]/20'
                  : 'text-fg-faint hover:bg-[var(--color-line-strong)] hover:text-fg'
              }`}
            >
              <AudioLines className="h-3.5 w-3.5" aria-hidden="true" />
              <Tooltip label={t('player.waveformHelp')} />
            </button>

            {/* Jump the list to the track that's playing — after scrolling or selecting
            another row, the playing one may be off-screen with no other way back. */}
            <button
              type="button"
              data-testid="player-reveal"
              onClick={onReveal}
              aria-label={t('player.reveal')}
              className="press relative flex h-7 w-7 items-center justify-center rounded-md text-fg-faint transition-colors hover:bg-[var(--color-line-strong)] hover:text-fg"
            >
              <Crosshair className="h-3.5 w-3.5" aria-hidden="true" />
              <Tooltip label={t('player.reveal')} />
            </button>
          </div>
        </div>
      </div>
    </>
  )
}

// Volume as a permanent strip at the left of the transport row: speaker and slider, both on
// screen at all times. Two earlier shapes failed the way the DJ actually works —
// floating it over the waveform stole the clicks meant for scrubbing the opening seconds, and
// popping it out on hover covered the title and the artwork. Fixed here it can cover nothing,
// and it leaves the title line entirely to the title, which is what a long remix name needs.
// Clicking the speaker mutes and clicking again restores the level, so the pre-mute value is
// remembered rather than lost to a zeroed slider. A real slider (rather than wheel-over-the-
// card) means adjusting volume never hijacks a scroll meant for the track list.
function VolumeControl({
  volume,
  onSetVolume,
  label,
  muteLabel,
  valueText,
}: {
  volume: number
  onSetVolume: (value: number) => void
  label: string
  muteLabel: string
  valueText: string
}): React.JSX.Element {
  const muted = volume === 0
  // Survives the trip to zero and back; seeded so the very first click on an already-muted
  // player still restores something audible rather than staying silent.
  const lastAudible = useRef(volume > 0 ? volume : 1)
  if (volume > 0) lastAudible.current = volume

  return (
    <span data-testid="player-volume-control" className="flex shrink-0 items-center gap-1.5">
      <button
        type="button"
        data-testid="player-volume-button"
        onClick={() => onSetVolume(muted ? lastAudible.current : 0)}
        aria-label={muteLabel}
        aria-pressed={muted}
        className={`press flex h-5 w-5 shrink-0 items-center justify-center rounded transition-colors ${
          muted
            ? 'text-[var(--color-accent)] hover:bg-[var(--color-line-strong)]'
            : 'text-fg-dim hover:bg-[var(--color-line-strong)] hover:text-fg'
        }`}
      >
        {muted ? (
          <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />
        ) : (
          <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
        )}
      </button>

      <input
        type="range"
        data-testid="player-volume-slider"
        aria-label={label}
        aria-valuetext={valueText}
        min={0}
        max={1}
        step={0.01}
        value={volume}
        onChange={(e) => onSetVolume(Number(e.target.value))}
        className="player-volume-range h-1 w-16 cursor-pointer"
      />
    </span>
  )
}
