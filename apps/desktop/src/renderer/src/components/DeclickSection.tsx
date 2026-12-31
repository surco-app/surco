import type React from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { declickFilter } from '../../../shared/declick'
import { losesTraktorCues } from '../../../shared/outputFormats'
import type { DeclickConfig, OutputFormat, TrimRange } from '../../../shared/types'
import { useClicks } from '../hooks/useClicks'
import { useDeclickAb } from '../hooks/useDeclickAb'
import { useDiskCacheSeed } from '../hooks/useDiskCacheSeed'
import { useMaximizedSection } from '../hooks/useEditorSections'
import { useWaveform } from '../hooks/useWaveform'
import { holdForAudition } from '../lib/auditionHolds'
import { clickFinding } from '../lib/clickFinding'
import { clickMarks, nextClick } from '../lib/clickMarks'
import { formatTime } from '../lib/duration'
import { DECELERATION_PER_MS, releaseVelocity, type TrailPoint } from '../lib/momentum'
import { prefersReducedMotion } from '../lib/motion'
import { formatFixed } from '../lib/numberFormat'
import { claimKeys } from '../lib/spaceClaim'
import type { TrackItem } from '../types'
import { AuditionButton } from './AuditionButton'
import { DeclickControls, MODES, NOISE_MODES, NoiseControls } from './DeclickControls'
import { FollowSide, type SideFollow } from './FollowSide'
import { MaximizedSection } from './MaximizedSection'
import { SectionBody } from './SectionBody'
import { SectionHeader } from './SectionHeader'
import { SectionPill } from './SectionPill'
import { SECTION_ROOT } from './SectionStrip'
import { Tooltip } from './Tooltip'
import { Strip, useWaveColors, ZOOM_MAX, zoomLabel } from './WaveformCompare'
import { WaveOverview } from './WaveOverview'
import { ZoomStepper } from './ZoomStepper'

const PLAYHEAD_FINE_STEP_SEC = 0.01
const PLAYHEAD_COARSE_STEP_SEC = 0.25
// How far a press on the zoomed wave may wander and still count as a click that places
// the cursor; past it the press is a hand dragging the view.
const PAN_SLOP_PX = 4
const COAST_REST_PX_PER_MS = 0.01
// Where a playhead brought back into view lands, as a fraction of the view from its left
// edge: enough wave ahead of it to see what is coming.
const FOLLOW_LEAD = 0.15

interface Props {
  value: DeclickConfig
  open: boolean
  onToggle: () => void
  onChange: (config: DeclickConfig) => void
  // The track the wave and the preview render from; both hide in multi-select, where
  // the anchor track's clicks would misrepresent the rest of the selection.
  inputPath: string
  // Which track it is, said when the section covers the list and the editor.
  item: TrackItem
  // How many tracks the mode below will apply to. The batch hands ONE declick override
  // to every selected track (see declickForJob), so with a selection open this is not
  // the anchor track's setting — it is all of them, and the section has to say so.
  selectedCount: number
  // The selected tracks carry different settings, so the header cannot state one of them
  // as if it were all; the mode picker keeps showing the anchor's value.
  mixed?: boolean
  // The export format the convert button will use — the cue warning only shows for
  // the formats that actually drop the cues.
  format: OutputFormat
  // The silence trim staged in the trim section, dimmed over this wave so the
  // audio the export drops reads at a glance here too.
  trim?: TrimRange
  // Given for a song cut from a vinyl side.
  ofSide?: SideFollow
}

const FINDING_ROW = 'col-start-1 row-start-1 flex flex-wrap items-center gap-x-4'
// Pulled out by its padding, so its words start in line with the finding when it goes under it.
const FINDING_ACTION = '-mx-2 shrink-0 whitespace-nowrap rounded-md px-2 py-1'
const LISTEN_ACTION =
  'press shrink-0 whitespace-nowrap rounded-md px-2 py-1.5 text-xs text-fg-muted transition-colors hover:bg-[var(--color-hover)] hover:text-fg'

// The per-track click-repair override: the clicks marked on the track's own wave, and
// an A/B of the repaired render against the original.
//
// This replaces the old "hear what gets removed" audition (the repair phase-inverted
// over the source, so only the excised clicks played). That answered an engineer's
// question — did the filter fire? — not the user's, which is "how does my record sound
// now, and is the repair eating my drums?". The removed-signal audition actively hid
// that failure: a chewed-up snare attack sounds like just one more click in it.
export function DeclickSection({
  value,
  open,
  onToggle,
  onChange,
  inputPath,
  item,
  selectedCount,
  mixed = false,
  format,
  trim,
  ofSide,
}: Props): React.JSX.Element {
  const { t: tr, i18n } = useTranslation()
  const waveColor = useWaveColors().after
  const isMulti = selectedCount > 1
  // A selection has no wave to give the window to, so it keeps the layout of the column.
  const full = useMaximizedSection().maximized === 'declick' && open && !isMulti
  // Whether the setting changes the audio at all — a click mode, the noise reduction, or
  // both. Clicks off with the noise on still has a result to render and hear.
  const repairs = declickFilter(value) !== null
  const solo = open && !isMulti
  useDiskCacheSeed('clicks', inputPath, open && !isMulti)
  useDiskCacheSeed('waveform', inputPath, open && !isMulti)
  const { data: clicks } = useClicks(inputPath, solo)
  const { data: wave } = useWaveform(inputPath, solo)
  const waveLoading = open && !isMulti && !wave
  // Off the wave the strip already loads, like the trim section — no extra probe.
  const durationSec = wave?.durationSec ?? 0
  // The staged trim as head/tail fractions, to dim the audio the export will drop.
  const trimShade =
    trim && durationSec > 0
      ? {
          startFrac: Math.max(0, (trim.startSec ?? 0) / durationSec),
          endFrac: Math.max(0, (durationSec - (trim.endSec ?? durationSec)) / durationSec),
        }
      : undefined
  const [zoom, setZoom] = useState(1)
  const [view, setView] = useState({ from: 0, to: 1 })
  const scrollerRef = useRef<HTMLDivElement>(null)
  const panRef = useRef<{ x: number; left: number; moved: boolean; trail: TrailPoint[] } | null>(
    null,
  )
  const coastRef = useRef(0)
  useEffect(() => () => cancelAnimationFrame(coastRef.current), [])
  // A mouse flick carries the view on and slows to a rest, as a trackpad already does through
  // the wheel. Motion the OS was asked to reduce stays where the hand left it. Anything else
  // that moves the view meanwhile (the overview, the wheel, a walk to a click) wins: the coast
  // gives up the moment the view is not where it last put it.
  const coast = (el: HTMLElement, velocity: number): void => {
    if (velocity === 0 || prefersReducedMotion()) return
    let v = velocity
    let prev = performance.now()
    let placed = el.scrollLeft
    const step = (): void => {
      if (Math.abs(el.scrollLeft - placed) > 1) return
      const now = performance.now()
      const dt = now - prev
      prev = now
      const max = el.scrollWidth - el.clientWidth
      const next = Math.min(max, Math.max(0, el.scrollLeft + v * dt))
      el.scrollLeft = next
      placed = el.scrollLeft
      v *= DECELERATION_PER_MS ** dt
      if (next > 0 && next < max && Math.abs(v) > COAST_REST_PX_PER_MS) {
        coastRef.current = requestAnimationFrame(step)
      }
    }
    coastRef.current = requestAnimationFrame(step)
  }

  const [rendered, setRendered] = useState<string | null>(null)
  const [rendering, setRendering] = useState(false)
  const [progress, setProgress] = useState(0)
  // The latest thing that went wrong, the one the DJ is owed an answer about.
  const [failure, setFailure] = useState<'load' | 'render' | null>(null)
  // The original on its own, with no render to compare it against: all there is to play with
  // nothing to repair, and where the clicks are heard before a repair is rendered. Loaded only
  // on that first press, like the render: most tracks are never listened to here.
  const [hearOriginal, setHearOriginal] = useState(false)
  // While the original is on, a render that lands waits: swapping it in would cut what sounds.
  const preview = hearOriginal ? null : rendered
  // What the DJ is waiting for: to hear the audio as soon as there is some, or to go from the
  // original that is on to the repaired version. The ref is what an answer that comes back
  // later reads.
  const [asked, setAsked] = useState<'play' | 'switch' | null>(null)
  const askedRef = useRef(asked)
  const ask = useCallback((next: 'play' | 'switch' | null): void => {
    askedRef.current = next
    setAsked(next)
  }, [])
  const ab = useDeclickAb(inputPath, preview ?? (hearOriginal ? inputPath : null))

  const playingRef = useRef(false)
  playingRef.current = ab.playing

  useEffect(() => {
    if (ab.failed) ask(null)
    if (!ab.ready || askedRef.current !== 'play') return
    ask(null)
    // A render outlasts the moment it was asked for: a section folded meanwhile, or a wave
    // gone with a wider selection, stays silent.
    if (solo) ab.play()
  }, [ab.ready, ab.failed, ab.play, solo, ask])

  // Folding the section or widening the selection takes the pause off the screen.
  useEffect(() => {
    if (!solo) ab.pause()
  }, [solo, ab.pause])

  useEffect(() => {
    setFailure((was) => (ab.failed ? 'load' : was === 'load' ? null : was))
  }, [ab.failed])

  useEffect(() => window.api.onDeclickPreviewProgress(setProgress), [])

  // Bumped by every render, cancel and preset change: an answer that comes back to an older
  // generation was cancelled or superseded, so it neither fails the section nor replaces
  // the audio of the preset now on screen.
  const renderGen = useRef(0)

  const render = useCallback(async (): Promise<void> => {
    const gen = ++renderGen.current
    setRendering(true)
    setFailure(null)
    setProgress(0)
    const out = await window.api.declickPreview(inputPath, value)
    if (gen !== renderGen.current) return
    setRendering(false)
    if (!out) {
      ask(null)
      setFailure('render')
      return
    }
    if (askedRef.current === 'switch') {
      // The original left playing during the render hands over to the repaired version.
      ask(playingRef.current ? 'play' : null)
      setHearOriginal(false)
    }
    setRendered(out.path)
  }, [inputPath, value, ask])

  // A preset change (or a new track) invalidates the render: the audio no longer matches
  // the dials, and playing on would tell the user Gentle sounds exactly like Strong. Kills
  // an in-flight render too — nobody should wait on audio they no longer asked for.
  //
  // A change on the track in front of the DJ also renders at once, so the audio is there, or
  // nearly, by the time they press play. Not on opening nor on a new track: a repair left on
  // would render every track the DJ walks past, and most are never listened to here.
  const lastRef = useRef({ mode: value.mode, noise: value.noise, inputPath })
  // biome-ignore lint/correctness/useExhaustiveDependencies: `value`'s fields are deliberately the trigger — a mode change is what invalidates the render.
  useEffect(() => {
    const last = lastRef.current
    lastRef.current = { mode: value.mode, noise: value.noise, inputPath }
    const picked = last.mode !== value.mode || last.noise !== value.noise
    if (picked && last.inputPath === inputPath && solo && repairs) void render()
    return () => {
      renderGen.current++
      void window.api.cancelDeclickPreview()
      setRendered(null)
      setHearOriginal(false)
      ask(null)
      setRendering(false)
      setProgress(0)
      setFailure(null)
    }
  }, [value.mode, value.noise, inputPath])

  // It reads the file, which on Windows blocks a conversion's rename over it as playing does. It
  // starts by itself, so a DJ who picks a repair and converts at once would run into it.
  useEffect(() => {
    if (!rendering) return
    return holdForAudition(inputPath, () => {
      renderGen.current++
      void window.api.cancelDeclickPreview()
      ask(null)
      setRendering(false)
      setProgress(0)
    })
  }, [rendering, inputPath, ask])

  const marks = useMemo(
    () => clickMarks(clicks?.marks ?? [], durationSec, view),
    [clicks, durationSec, view],
  )
  const revealRef = useRef(false)
  const loaded = preview !== null || hearOriginal
  const playOriginal = useCallback((): void => {
    ask('play')
    setHearOriginal(true)
  }, [ask])
  // The audio may still be loading, unasked, after a render nobody waited for: then it starts
  // when it lands. One that failed is loaded again by play itself.
  const start = useCallback((): void => {
    if (!ab.ready) ask('play')
    if (ab.ready || ab.failed) ab.play()
  }, [ab.ready, ab.failed, ab.play, ask])
  const jump = useCallback(
    (sec: number) => {
      revealRef.current = true
      ab.seek(sec)
      if (!loaded) playOriginal()
      else if (!ab.playing) start()
    },
    [ab, loaded, playOriginal, start],
  )
  // Where the areas of two marks overlap, the press belongs to the nearer one, not to the one
  // painted on top. A press from the keyboard has no position and is the focused mark's own.
  const markLayerRef = useRef<HTMLDivElement>(null)
  const jumpFrom = (e: React.MouseEvent, own: number): void => {
    const rect = markLayerRef.current?.getBoundingClientRect()
    if (e.detail === 0 || !rect || rect.width === 0) {
      jump(own)
      return
    }
    const pressed = ((e.clientX - rect.left) / rect.width) * durationSec
    const away = (sec: number): number => Math.abs(sec - pressed)
    jump(marks.reduce((best, m) => (away(m.sec) < away(best) ? m.sec : best), own))
  }
  const skip = useCallback(() => {
    const next = nextClick(clicks?.marks ?? [], ab.at)
    if (next !== null) jump(next)
  }, [clicks, ab.at, jump])

  // Space is play/pause everywhere in Surco, so it has to work on this transport too —
  // but the same press would ALSO start the mini-player, and the user would be judging
  // the A/B with the whole track blaring underneath it. Claiming the key (rather than
  // rebinding it) is the app's answer to exactly this.
  //
  // Claimed for the WHOLE open section, not just once a preview exists: the user looking
  // at this wave means "play what I am looking at" by Space, and gating the claim on a
  // rendered preview is what let the press fall through and start the mini-player. With
  // nothing rendered the key does the render — it is the row's play button — so the
  // gesture always acts on the wave in front of them.
  //
  // Nothing to repair is no exception: there is still a wave and a cursor on it, so the
  // key plays the original from there. Only a selection, which shows no wave, leaves it to the
  // mini-player, whatever the mode.
  const playPause = (): void => {
    if (loaded) {
      if (ab.playing) ab.pause()
      else start()
    } else if (!repairs) {
      playOriginal()
    } else if (asked === 'play') {
      // Takes back the wait, not the render: it goes on, so the next press has it sooner.
      ask(null)
    } else {
      ask('play')
      if (!rendering) void render()
    }
  }
  const switchVersion = (): void => {
    if (preview) ab.toggle()
    else if (asked === 'switch') ask(null)
    else if (rendered) {
      ask(ab.playing ? 'play' : null)
      setHearOriginal(false)
    } else {
      ask('switch')
      if (!rendering) void render()
    }
  }
  const spaceRef = useRef<() => void>(() => {})
  spaceRef.current = playPause
  useEffect(() => {
    if (!solo) return
    return claimKeys({ play: () => spaceRef.current() })
  }, [solo])

  // The overlay lives INSIDE the zoomed strip, so its own width is already the zoomed
  // width of the whole track — the ratio across it is the fraction of the track, at any
  // zoom, with no need to map through the visible window (the same reason the marks can
  // be positioned by plain percentage).
  const scrubFrom = useCallback(
    (clientX: number, el: HTMLElement): void => {
      if (durationSec <= 0) return
      const rect = el.getBoundingClientRect()
      const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width))
      ab.seek(ratio * durationSec)
    },
    [ab, durationSec],
  )

  const panTo = useCallback((from: number): void => {
    const el = scrollerRef.current
    if (!el) return
    el.scrollLeft = Math.min(el.scrollWidth - el.clientWidth, Math.max(0, from * el.scrollWidth))
  }, [])

  // Zoomed in, the view keeps the playhead on screen: playback walking off the edge and
  // a jump to a click out of sight both bring it back. A playhead that was ALREADY out of
  // view is left there — the user dragged away to look at something else, and yanking
  // them back on every timeupdate would make the hand useless while it plays.
  const prevAtRef = useRef(ab.at)
  useEffect(() => {
    const prev = prevAtRef.current
    prevAtRef.current = ab.at
    const forced = revealRef.current
    revealRef.current = false
    const el = scrollerRef.current
    if (zoom <= 1 || !el || el.scrollWidth === 0 || durationSec <= 0) return
    const from = el.scrollLeft / el.scrollWidth
    const to = (el.scrollLeft + el.clientWidth) / el.scrollWidth
    const inView = (sec: number): boolean => sec / durationSec >= from && sec / durationSec <= to
    if (inView(ab.at) || (!forced && !inView(prev))) return
    panTo(ab.at / durationSec - (to - from) * FOLLOW_LEAD)
  }, [ab.at, zoom, durationSec, panTo])

  // Every fix that is on, in chain order after the clicks; the first part capitalised
  // for whichever one leads.
  const rowParts = [
    value.mode !== 'off' ? tr(`declick.row.${value.mode}`) : null,
    value.noise !== 'off' ? tr(`declick.rowNoise.${value.noise}`) : null,
  ].filter((p): p is string => p !== null)
  const rowSentence =
    rowParts.length === 0
      ? tr('declick.row.off')
      : rowParts.join(' · ').replace(/^./, (c) => c.toLocaleUpperCase(i18n.language))

  const count = clicks?.count
  // The detector reads the first eight minutes (CLICK_SCAN_SECONDS). Past that nothing was
  // analysed, and a wave that simply stops marking would read as a clean tail — so the
  // unscanned tail says so rather than lying by omission.
  const unscanned = clicks && durationSec > clicks.scannedSec + 1
  const estimate =
    !isMulti && typeof count === 'number'
      ? count > 0
        ? tr('declick.estimatePill', { count })
        : tr('declick.estimateNonePill')
      : undefined

  const plan = repairs && !mixed ? rowSentence : undefined

  const finding = clicks ? clickFinding(clicks.marks) : null
  const findingText = !finding
    ? undefined
    : finding.kind === 'together'
      ? tr(count === 1 ? 'declick.finding.single' : 'declick.finding.together', {
          count,
          time: formatTime(finding.atSec),
        })
      : tr(`declick.finding.${finding.kind}`, { count })
  // The clicks are in the original, so that is the version heard, rendered preview or not.
  const hear = (): void => {
    if (preview && ab.side === 'repaired') ab.toggle()
    jump(clicks?.marks[0] ?? 0)
  }

  // Which version the row plays, and whether there is another one to switch to.
  const side = preview ? ab.side : repairs && !hearOriginal ? 'repaired' : 'original'
  const sideLabel = tr(side === 'repaired' ? 'declick.hearingRepaired' : 'declick.hearingOriginal')
  const canSwitch = preview !== null || (repairs && hearOriginal)
  const willRender = repairs && !loaded
  const stops = willRender && asked === 'play'
  const playLabel = stops
    ? tr('common.cancel')
    : tr(willRender ? 'declick.preview' : ab.playing ? 'declick.pause' : 'declick.play')
  const playTip = rendering
    ? `${playLabel} · ${tr('declick.rendering', { percent: Math.round(progress * 100) })}`
    : willRender
      ? tr('declick.previewHint')
      : undefined
  // Audio loading by itself after a render nobody waited for shows nothing.
  const awaited = ab.loading && (asked === 'play' || ab.ready)

  const explain = (name: string, text: string): string =>
    tr('declick.helpEntry', { name: tr(name), text: tr(text) })
  const help = [
    explain('declick.clicksLabel', 'declick.modeHint.off'),
    ...MODES.filter((m) => m !== 'off').map((m) =>
      explain(`declick.mode.${m}`, `declick.modeHint.${m}`),
    ),
    explain('declick.noiseLabel', 'declick.noiseHint.off'),
    ...NOISE_MODES.filter((m) => m !== 'off').map((m) =>
      explain(`declick.noiseMode.${m}`, `declick.noiseHint.${m}`),
    ),
  ].join(' ')

  // Its room is that of its longest text from the start, so the scan landing does not push the
  // wave down.
  const findingRow = (
    <div className="grid min-h-6 text-xs tabular-nums">
      {(['together', 'spread'] as const).map((kind) => (
        <div
          key={kind}
          data-testid="declick-finding-sizer"
          aria-hidden="true"
          className={`invisible ${FINDING_ROW}`}
        >
          <span>{tr(`declick.finding.${kind}`, { count: 8888, time: '88:88' })}</span>
          <span className={FINDING_ACTION}>{tr('declick.finding.hear', { count: 8888 })}</span>
        </div>
      ))}
      <div className={FINDING_ROW}>
        <span data-testid="declick-finding" className="min-w-0 text-fg-muted">
          {findingText}
        </span>
        {finding && finding.kind !== 'none' && (
          <button
            type="button"
            data-testid="declick-hear"
            onClick={hear}
            className={`press ${FINDING_ACTION} text-[var(--color-accent)] hover:bg-[var(--color-hover)]`}
          >
            {tr('declick.finding.hear', { count })}
          </button>
        )}
      </div>
    </div>
  )
  const strip = (
    <Strip
      wave={wave}
      loading={waveLoading}
      loudness={undefined}
      // A literal colour, never a CSS var: this is a canvas fillStyle, and a
      // canvas silently ignores `var(...)` — leaving whatever fillStyle was set
      // last, which is the clip red, so the whole wave painted red.
      color={waveColor}
      inputPath={inputPath}
      zoom={zoom}
      onZoomChange={setZoom}
      onViewChange={setView}
      trimShade={trimShade}
      scrollerRef={scrollerRef}
      fill={full}
    >
      {/* Scrubbable, like the player's own strip: without it the only reachable
                    points in the track are the click marks, so "how did this passage come
                    out?" — the actual question — has no answer. Placing the cursor does
                    NOT start playback: aiming and auditioning are different gestures, and
                    audio bursting out of a click meant to position would teach the user to
                    stop touching the wave. */}
      {/* Zoomed in, the wave is also the hand that moves the view: a press that
                    drags pans it, one that stays put still places the cursor. Unzoomed
                    there is nothing to pan, so a drag scrubs as it always has. */}
      <div
        data-testid="declick-marks"
        className={`absolute inset-0 ${
          zoom > 1 ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'
        }`}
        role="slider"
        tabIndex={0}
        aria-label={tr('declick.playheadLabel')}
        aria-valuemin={0}
        aria-valuemax={Number(durationSec.toFixed(2))}
        aria-valuenow={Number(ab.at.toFixed(2))}
        aria-valuetext={`${formatFixed(ab.at, 2, i18n.language)} s`}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture?.(e.pointerId)
          cancelAnimationFrame(coastRef.current)
          const el = scrollerRef.current
          if (zoom > 1 && el) {
            panRef.current = {
              x: e.clientX,
              left: el.scrollLeft,
              moved: false,
              trail: [{ at: el.scrollLeft, t: performance.now() }],
            }
            return
          }
          scrubFrom(e.clientX, e.currentTarget)
        }}
        onPointerMove={(e) => {
          if (!e.currentTarget.hasPointerCapture?.(e.pointerId)) return
          const pan = panRef.current
          const el = scrollerRef.current
          if (!pan || !el) return scrubFrom(e.clientX, e.currentTarget)
          const dx = e.clientX - pan.x
          if (!pan.moved && Math.abs(dx) < PAN_SLOP_PX) return
          pan.moved = true
          el.scrollLeft = Math.min(el.scrollWidth - el.clientWidth, Math.max(0, pan.left - dx))
          pan.trail.push({ at: el.scrollLeft, t: performance.now() })
        }}
        onPointerUp={(e) => {
          const pan = panRef.current
          panRef.current = null
          if (pan && !pan.moved) scrubFrom(pan.x, e.currentTarget)
          const el = scrollerRef.current
          if (pan?.moved && el) coast(el, releaseVelocity(pan.trail, performance.now()))
        }}
        onPointerCancel={() => {
          panRef.current = null
        }}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
          if (durationSec <= 0) return
          e.preventDefault()
          const step = e.shiftKey ? PLAYHEAD_COARSE_STEP_SEC : PLAYHEAD_FINE_STEP_SEC
          const next = ab.at + (e.key === 'ArrowLeft' ? -step : step)
          ab.seek(Math.min(durationSec, Math.max(0, next)))
        }}
      />
      {/* The marks sit BESIDE the slider, not inside it: a slider's children are
                    presentational to assistive tech, so nested buttons dropped out of the
                    accessibility tree, and a control inside a control leaves a press
                    ambiguous. The layer lets bare wave through to the slider below; only
                    the marks themselves take the pointer. */}
      <div
        ref={markLayerRef}
        data-testid="declick-mark-layer"
        className="pointer-events-none absolute inset-0 overflow-hidden"
      >
        {marks.map((m) => (
          <button
            key={m.sec}
            type="button"
            data-testid="declick-mark"
            data-repaired={value.mode !== 'off' || undefined}
            aria-label={tr('declick.markLabel', {
              sec: formatFixed(m.sec, 2, i18n.language),
            })}
            // A mark, unlike bare wave, DOES audition on click: a click lasts
            // milliseconds, so "put the cursor near it" would be useless — the
            // whole point of marking one is to hear that exact click.
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => jumpFrom(e, m.sec)}
            // Deliberately narrow (3px, barely wider than the 1px line it
            // wraps): a dusty side carries dozens of marks, and a fat hit box
            // would carpet the wave — every attempt to place the cursor would
            // land on a mark instead, making the track unscrubbable.
            // As notches, only the wave's edges around them take the pointer: between
            // them it looks bare, and there a press places the cursor.
            className={`absolute inset-y-0 w-[3px] -translate-x-1/2 ${
              value.mode === 'off' ? 'pointer-events-auto cursor-pointer' : 'pointer-events-none'
            }`}
            style={{ left: `${m.pct}%` }}
          >
            {value.mode === 'off' ? (
              <span className="pointer-events-none absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-warn" />
            ) : (
              <>
                <span
                  data-testid="declick-notch"
                  className="pointer-events-auto absolute top-0 left-1/2 h-3 w-2 -translate-x-1/2 cursor-pointer"
                >
                  <span className="absolute top-0 left-1/2 h-2 w-0.5 -translate-x-1/2 bg-good" />
                </span>
                <span
                  data-testid="declick-notch"
                  className="pointer-events-auto absolute bottom-0 left-1/2 h-3 w-2 -translate-x-1/2 cursor-pointer"
                >
                  <span className="absolute bottom-0 left-1/2 h-2 w-0.5 -translate-x-1/2 bg-good" />
                </span>
              </>
            )}
          </button>
        ))}
      </div>
      {/* Shown as soon as there is a wave, not only once a preview exists:
                    it is the cursor the user is aiming, so it has to be visible while
                    they aim it. */}
      {durationSec > 0 && (
        <span
          data-testid="declick-playhead"
          className="pointer-events-none absolute inset-y-0 w-px bg-fg"
          style={{ left: `${(ab.at / durationSec) * 100}%` }}
        />
      )}
    </Strip>
  )
  // One height in every state, so nothing under it moves while a render runs, lands or fails.
  // In the narrowest editor the zoom goes under the words, one over the other beside play.
  const listen = (
    <div
      data-testid="declick-listen"
      className="flex h-9 items-center gap-1 @max-[24rem]:h-22 @max-[24rem]:flex-wrap @max-[24rem]:content-start"
    >
      {/* Off with aria-disabled while the audio loads: a native disabled would drop the focus
                    the press left on it. */}
      <AuditionButton
        testid={willRender ? 'declick-render' : 'declick-play'}
        label={playLabel}
        labelTellsState
        tip={playTip}
        playing={ab.playing || awaited}
        waiting={awaited}
        blocked={awaited}
        ringed
        progress={rendering ? progress : undefined}
        stops={stops}
        // The second press of a double click would take back what the first one asked for.
        onClick={(e) => {
          if (!stops || e.detail < 2) playPause()
        }}
      />
      <div className="flex min-w-0 flex-1 items-center gap-1 @max-[24rem]:basis-[calc(100%-2.5rem)] @max-[24rem]:flex-col @max-[24rem]:items-start @max-[24rem]:gap-0">
        {(count ?? 0) > 0 ? (
          <button type="button" data-testid="declick-skip" onClick={skip} className={LISTEN_ACTION}>
            {tr('declick.nextClick')}
          </button>
        ) : (
          // Its place is kept, so the clicks landing do not push the switch.
          <span aria-hidden="true" className={`invisible ${LISTEN_ACTION}`}>
            {tr('declick.nextClick')}
          </span>
        )}
        {/* As wide as the longer of its two texts, so a press moves nothing. */}
        <div className="grid justify-items-start">
          {(['declick.hearingRepaired', 'declick.hearingOriginal'] as const).map((key) => (
            <span
              key={key}
              data-testid="declick-ab-sizer"
              aria-hidden="true"
              className={`invisible col-start-1 row-start-1 ${LISTEN_ACTION}`}
            >
              {tr(key)}
            </span>
          ))}
          {/* The A/B itself. One button, not two: the user is answering a single
                          question — "is the repaired one better?" — and the switch has to be
                          instant, because the difference that matters (a softened transient)
                          does not survive a gap in the audio. */}
          {canSwitch ? (
            <button
              type="button"
              data-testid="declick-ab"
              onClick={switchVersion}
              className={`col-start-1 row-start-1 ${LISTEN_ACTION}`}
            >
              <span
                data-testid="declick-ab-state"
                className={side === 'repaired' ? 'text-accent' : undefined}
              >
                {sideLabel}
              </span>
              <Tooltip
                label={tr(
                  preview
                    ? 'declick.abHint'
                    : asked === 'switch'
                      ? 'common.cancel'
                      : 'declick.previewHint',
                )}
              />
            </button>
          ) : (
            <span
              data-testid="declick-ab-state"
              className="col-start-1 row-start-1 whitespace-nowrap px-2 py-1.5 text-xs text-fg-dim"
            >
              {sideLabel}
            </span>
          )}
        </div>
      </div>
      <ZoomStepper
        label={zoomLabel(zoom, i18n.language)}
        onOut={() => setZoom((z) => Math.max(1, z / 2))}
        onIn={() => setZoom((z) => Math.min(ZOOM_MAX, z * 2))}
        onReset={() => setZoom(1)}
        outDisabled={zoom <= 1}
        inDisabled={zoom >= ZOOM_MAX}
        resetDisabled={zoom <= 1}
        labels={{
          out: tr('editor.waveformZoomOut'),
          in: tr('editor.waveformZoomIn'),
          reset: tr('editor.waveformZoomReset'),
        }}
        testids={{
          out: 'waveform-zoom-out',
          in: 'waveform-zoom-in',
          reset: 'waveform-zoom-reset',
        }}
      />
    </div>
  )
  const ladders = (
    <>
      <DeclickControls
        value={value.mode}
        onChange={(mode) => onChange({ ...value, mode })}
        inline
      />
      <NoiseControls
        value={value.noise}
        onChange={(noise) => onChange({ ...value, noise })}
        inline
      />
    </>
  )
  const notices = (
    <>
      {ofSide && <FollowSide {...ofSide} testid="follow-side-declick" />}
      {!isMulti && unscanned && (
        <p data-testid="declick-unscanned" className="mt-2 text-xs text-fg-dim">
          {tr('declick.unscanned', { minutes: Math.floor(clicks.scannedSec / 60) })}
        </p>
      )}
      {!isMulti && (
        <Notice
          statusTestid="declick-failure-status"
          texts={[
            { testid: 'declick-load-failed', text: tr('declick.loadFailed') },
            { testid: 'declick-failed', text: tr('declick.previewFailed') },
          ]}
          shown={
            failure === 'load'
              ? 'declick-load-failed'
              : failure === 'render'
                ? 'declick-failed'
                : null
          }
        />
      )}
      {/* A selection has no wave to hold still, so there the warning takes room only
              when it applies. */}
      {losesTraktorCues(format) && (!isMulti || repairs) && (
        <Notice
          texts={[{ testid: 'declick-cue-warning', text: tr('declick.cueWarning') }]}
          shown={repairs ? 'declick-cue-warning' : null}
        />
      )}
    </>
  )
  if (full)
    return (
      <div data-testid="editor-declick" className="h-full">
        <MaximizedSection
          item={item}
          title={tr('declick.title')}
          help={help}
          finding={findingRow}
          controls={
            <>
              {listen}
              <div
                data-testid="declick-ladders"
                className="mt-3 grid grid-cols-[max-content_minmax(0,1fr)_max-content_minmax(0,1fr)] items-center gap-x-4"
              >
                {ladders}
              </div>
              {notices}
            </>
          }
        >
          {/* Its height is there before the wave, which would otherwise shrink as it lands. */}
          <div className="h-10 shrink-0 rounded-lg bg-[var(--color-field)]">
            {wave && (
              <WaveOverview
                tall
                wave={wave}
                color={waveColor}
                views={[view]}
                marks={clicks?.marks}
                repaired={value.mode !== 'off'}
                atSec={ab.at}
                shade={trimShade}
                onPan={panTo}
              />
            )}
          </div>
          {strip}
        </MaximizedSection>
      </div>
    )
  return (
    <div data-testid="editor-declick" className={SECTION_ROOT}>
      <SectionHeader
        title={tr('declick.title')}
        open={open}
        onToggle={onToggle}
        // A wave-work section, so it earns the maximize toggle like Trim: the
        // clicks-found strip reads far better with the whole window to mark them in.
        sectionId="declick"
        maximizable
        help={help}
        helpDescription={tr('declick.hint')}
        // With the clicks counted, a count and no plan after it already says it is off.
        summary={mixed ? tr('declick.row.mixed') : repairs || estimate ? undefined : rowSentence}
        summaryTestId="declick-row-sentence"
        summaryTone="muted"
        // Open, the finding right under the header says it.
        state={
          !open && (estimate || plan) ? (
            <>
              {estimate && (
                <SectionPill tone="neutral" testid="declick-estimate-pill" numeric>
                  {estimate}
                </SectionPill>
              )}
              {plan && (
                <SectionPill tone="accent" testid="declick-row-sentence">
                  {plan}
                </SectionPill>
              )}
            </>
          ) : null
        }
        stateLabel={[estimate, plan].filter(Boolean).join(' · ')}
      />
      <SectionBody open={open}>
        <div className="mt-4 @container">
          {/* Above the control, so it is read before the mode is picked rather than
              after. Hiding the waveform was the only thing multi-select changed, which
              left this looking exactly like the single-track case. */}
          {isMulti && (
            <p data-testid="declick-scope" className="mb-3 text-xs text-fg-dim">
              {tr('declick.appliesToSelection')}
            </p>
          )}
          {!isMulti && (
            <div>
              <div className="mb-1.5">{findingRow}</div>
              {strip}
              {/* The height of the overview with its margin, zoomed or not: the zoom buttons sit
                  under it, and the first press would move them away from the pointer. flow-root
                  keeps that margin inside. */}
              <div data-testid="declick-overview-slot" className="flow-root h-6.5">
                {zoom > 1 && wave && (
                  <WaveOverview
                    wave={wave}
                    color={waveColor}
                    views={[view]}
                    marks={clicks?.marks ?? []}
                    repaired={value.mode !== 'off'}
                    atSec={ab.at}
                    onPan={panTo}
                  />
                )}
              </div>
              <div className="mt-1.5">{listen}</div>
            </div>
          )}
          {/* Below 18rem the longest label («Hintergrundrauschen») leaves the options less than
              two columns of their longest word, so it goes above them. */}
          <div className={`@container ${isMulti ? '' : 'mt-3'}`}>
            <div
              data-testid="declick-ladders"
              className="grid grid-cols-1 items-center gap-x-4 gap-y-1.5 @[18rem]:grid-cols-[max-content_minmax(0,1fr)]"
            >
              {ladders}
            </div>
          </div>
          {notices}
        </div>
      </SectionBody>
    </div>
  )
}

// The line where one of `texts` may show. Its room is there before any does: the section may
// close a scrolling editor, where getting shorter would clamp the scroll and move the wave.
function Notice({
  texts,
  shown,
  statusTestid,
}: {
  texts: { testid: string; text: string }[]
  shown: string | null
  // Reads the text out when it arrives, for one that answers no press of the moment. The region
  // is mounted from the start: one that appears together with its text is not announced.
  statusTestid?: string
}): React.JSX.Element {
  const notice = texts.find((t) => t.testid === shown)
  return (
    <div className="mt-2 grid text-xs text-warn">
      {texts.map((t) => (
        <span
          key={t.testid}
          data-testid="declick-notice-sizer"
          aria-hidden="true"
          className="invisible col-start-1 row-start-1"
        >
          {t.text}
        </span>
      ))}
      <div
        data-testid={statusTestid}
        role={statusTestid ? 'status' : undefined}
        className="col-start-1 row-start-1"
      >
        {notice && <p data-testid={notice.testid}>{notice.text}</p>}
      </div>
    </div>
  )
}
