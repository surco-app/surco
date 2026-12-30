import { Columns2, Layers2, Rows2 } from 'lucide-react'
import type React from 'react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import type {
  LoudnessResult,
  NormalizeConfig,
  TrimRange,
  WaveformResult,
  WaveformScan,
} from '../../../shared/types'
import { useAnimatedNumber } from '../hooks/useAnimatedNumber'
import { useBoxRaster } from '../hooks/useBoxRaster'
import { useConversionLevels } from '../hooks/useConversionLevels'
import { useSkeletonHandoff } from '../hooks/useSkeletonHandoff'
import { useThemeRgb } from '../hooks/useThemeRgb'
import { useTrackLoudness } from '../hooks/useTrackLoudness'
import { useWaveform, useWaveformScan } from '../hooks/useWaveform'
import { useWaveformWindow, windowFor } from '../hooks/useWaveformWindow'
import { formatTime, timeTicks } from '../lib/duration'
import { formatUpTo } from '../lib/numberFormat'
import { bucketsIn, formatDb, formatGain, keptPart, predictNormalized } from '../lib/quality'
import { clippedCount, drawOutline, drawWaveform, previewPeaks } from '../lib/waveform'
import { Tooltip } from './Tooltip'
import { WaveformSkeleton } from './WaveformSkeleton'
import { WaveOverview } from './WaveOverview'
import { ZoomStepper } from './ZoomStepper'

// Half the player strip's raster per side-by-side column (each sits in half the
// panel width); the overlaid canvas spans the panel, so it gets the full raster.
const CANVAS_W = 600
// The overlaid canvas spans the panel, so it gets the full raster.
const OVERLAY_W = 1200
// 1.5× the strips' 96 CSS px, so the taller wave stays supersampled-crisp.
const CANVAS_H = 144

// The deepest zoom step, shared with the trim section: ×256 across a 6-minute
// track puts ~1.4 s in the visible panel — cut-placing territory. Past ×8 the
// strip stops stretching the 8192 overview buckets and re-decodes the visible
// window at full fidelity (useWaveformWindow), so depth keeps real detail
// instead of widening blocks.
export const ZOOM_MAX = 256

// Where the viewport canvas takes over from the stretched base raster: at ×8 the
// base still has ≥2 buckets per panel pixel; deeper, the re-decode earns its keep.
const HIRES_MIN_ZOOM = 8
// The stretched base raster's bitmap cap, safely under Chromium's per-dimension
// canvas ceiling; past it the base blurs, but the hi-res canvas covers it there.
const BASE_RASTER_MAX = 32640

// Once the hi-res canvas is drawing the visible detail (past HIRES_MIN_ZOOM), the base is
// only the blurry backdrop at the edges — so it needs no more than a couple of panels of
// pixels. Rasterizing it to the full zoom×width instead built a canvas tens of thousands
// of pixels wide: a huge GPU bitmap that janked the editor and, un-clipped for a frame
// while a re-render (an auto-match tick) resettled the layout, smeared across the app.
const BASE_RASTER_HIRES_CAP = 4096
// The base bitmap's cap on the whole window, where it is some 1300 px tall too: one pixel per
// bucket is all the detail it has, and wider only costs memory.
const FILL_RASTER_MAX = 8192

// How long the preview takes to grow or shrink into the option just picked: enough for the
// eye to follow which way the wave went.
const GAIN_MS = 240

// The ×N chip's text: pinch zoom makes the factor continuous, so round to what
// the eye needs — tenths under ×10, whole steps above ("×3.4", "×27").
export function zoomLabel(zoom: number, language: string): string {
  return `×${zoom >= 10 ? Math.round(zoom) : formatUpTo(zoom, 1, language)}`
}

// The colour key the wave names' dots repeat: the converted file keeps the player's
// accent, the source goes to the faint ink so "louder than before" reads as accent fringes
// growing past it in the overlaid view. Theme tokens, so both follow a theme switch.
export function useWaveColors(): { after: string; before: string } {
  const accent = useThemeRgb('--color-accent')
  const faint = useThemeRgb('--color-fg-faint')
  return { after: `rgba(${accent}, 0.8)`, before: `rgba(${faint}, 0.7)` }
}

export type CompareView = 'side' | 'overlay'
type CompareViewState = [CompareView, (view: CompareView) => void]

type SplitState = [boolean, React.Dispatch<React.SetStateAction<boolean>>]

interface StripData {
  wave: (WaveformResult & Partial<WaveformScan>) | null | undefined
  loading: boolean
  loudness: LoudnessResult | null | undefined
}

// One file's decoded envelope plus its measurement — for the "after" side that's
// the converted output, the figures that say what normalization actually applied.
// Both share the per-path caches the player and the loudness readout warm. The compare
// strip is the one consumer of the clip/channel scan (marks + split L/R), so it fetches
// that separate probe and merges its flags onto the wave — the rest of the strip keeps
// reading wave.clipped / wave.channels unchanged, none the wiser that they now arrive
// from their own cache entry rather than baked into the peaks probe.
function useStripData(path: string, enabled: boolean): StripData {
  const { data: peaks } = useWaveform(path, enabled)
  const { data: scan } = useWaveformScan(path, enabled)
  const { data: loudness } = useTrackLoudness(path, enabled)
  // Memoized because this object is the draw effect's first dependency, and rebuilding
  // it per render made every parent render repaint the canvas — 8192 buckets, ~32k
  // canvas operations — for a wave that had not changed. The probes it merges are
  // themselves stable references from the query cache, so the merge only re-runs when
  // one of them actually lands.
  const wave = useMemo(
    () => (peaks ? { ...peaks, clipped: scan?.clipped, channels: scan?.channels } : peaks),
    [peaks, scan],
  )
  // Skeleton from the moment the strip is enabled until the wave lands — not `isFetching`,
  // which is briefly false after enable but before the query starts, leaving an empty
  // canvas. Same rule Trim/Grid use (`open && !wave`) so no blank strip shows on open.
  return { wave, loading: enabled && !peaks, loudness }
}

interface Level {
  lufs: number
  truePeakDb: number
}

function measuredLevel(loudness: LoudnessResult | null | undefined): Level | null {
  return loudness ? { lufs: loudness.integratedLufs, truePeakDb: loudness.truePeakDb } : null
}

// Volume, peak and gain, before and after. Every value has a cell of its own width and the
// line is laid out even with nothing measured, so no option can wrap or resize it. A
// figure that reads the same before and after is written once, with the room of the arrow and
// the result after it.
function Figures({
  before,
  after,
  predicted,
  peakLabel,
  roomy = false,
}: {
  before: Level | null
  after: Level | null
  predicted: boolean
  peakLabel?: React.ReactNode
  // With a line to themselves they stand further apart.
  roomy?: boolean
}): React.JSX.Element {
  const { t: tr, i18n } = useTranslation()
  // A silent file measures -∞, which is no level to compare.
  const known =
    before && after && [before, after].every((l) => Number.isFinite(l.lufs + l.truePeakDb))
      ? { before, after }
      : null
  const change = (label: React.ReactNode, key: keyof Level, unit: string): React.JSX.Element => {
    const from = known && formatDb(known.before[key], i18n.language)
    const to = known && formatDb(known.after[key], i18n.language)
    const same = from !== null && from === to
    return (
      <span className="whitespace-nowrap">
        {label}{' '}
        <span className={`inline-block w-[4.5ch] text-right ${same ? 'font-medium text-fg' : ''}`}>
          {from}
        </span>
        {same ? (
          <>
            {' '}
            {units(unit)}
            <span aria-hidden="true" className="inline-block w-[7ch]" />
          </>
        ) : (
          <>
            <span className="inline-block w-[2.5ch] text-center">{' → '}</span>
            <span className="inline-block w-[4.5ch] text-right font-medium text-fg">{to}</span>{' '}
            {units(unit)}
          </>
        )}
      </span>
    )
  }
  // A narrow editor leaves the units to a screen reader, or the gain goes to a second line. In
  // the narrowest each figure has a line of its own, with room for them.
  const units = (unit: string): React.JSX.Element => (
    <span className={roomy ? undefined : 'sr-only @max-[18rem]:not-sr-only @[27rem]:not-sr-only'}>
      {unit}
    </span>
  )
  const estimate = predicted && known ? tr('normalize.predictionEstimate') : undefined
  // The red peak has its own hint, and the two would open one over the other.
  const [onButton, setOnButton] = useState(false)
  const noteButton = (e: React.SyntheticEvent): void =>
    setOnButton((e.target as Element).closest('button') !== null)
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset is for form controls; the role only lets the line carry its name and description.
    <div
      role="group"
      aria-label={tr('editor.loudnessGroupLoudness')}
      aria-description={estimate}
      onPointerOver={noteButton}
      onFocus={noteButton}
      onBlur={() => setOnButton(false)}
      data-testid="waveform-figures"
      className={`flex min-w-0 flex-wrap ${roomy ? 'gap-x-5' : 'gap-x-3'} gap-y-0.5 text-label tabular-nums text-fg-dim ${known ? '' : 'invisible'}`}
    >
      {change(tr('player.volume'), 'lufs', 'LUFS')}
      {change(peakLabel ?? tr('editor.loudnessPeakLabel'), 'truePeakDb', 'dBTP')}
      <span className="whitespace-nowrap">
        {tr('editor.waveformGain')}{' '}
        <span className="inline-block w-[5ch] text-right font-medium text-fg">
          {known && (
            <span data-testid="waveform-gain-delta">
              {formatGain(known.after.lufs - known.before.lufs, i18n.language)}
            </span>
          )}
        </span>
        {' dB'}
      </span>
      {estimate && <Tooltip label={onButton ? '' : estimate} />}
    </div>
  )
}

// On the whole window the wave takes the height left over and the figures go up beside what
// the section found.
export interface FullWindow {
  figuresSlot: HTMLElement | null
}
const FULL_COLUMN = 'flex min-h-0 flex-1 flex-col gap-3'

// The one place the section draws its wave, shared by the preview and the before/after pair
// so swapping one for the other moves nothing. The wave goes first and everything under it
// has a fixed size.
function WaveSlot({
  before,
  after,
  predicted = false,
  peakLabel,
  full,
  children,
}: {
  before: Level | null
  after: Level | null
  predicted?: boolean
  peakLabel?: React.ReactNode
  full?: FullWindow
  children: React.ReactNode
}): React.JSX.Element {
  const figures = (
    <Figures
      before={before}
      after={after}
      predicted={predicted}
      peakLabel={peakLabel}
      roomy={full !== undefined}
    />
  )
  if (full)
    return (
      <div data-testid="normalize-wave-slot" className={FULL_COLUMN}>
        {full.figuresSlot && createPortal(figures, full.figuresSlot)}
        {children}
      </div>
    )
  return (
    <div data-testid="normalize-wave-slot">
      {children}
      <div className="mt-1.5 @container">{figures}</div>
    </div>
  )
}

// Which file a wave belongs to, beside the colour it is drawn in.
function WaveName({ name, color }: { name: string; color: string }): React.JSX.Element {
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-label text-fg-dim">
      <span
        aria-hidden="true"
        className="h-1.5 w-1.5 shrink-0 rounded-full"
        style={{ background: color }}
      />
      <span className="truncate">{name}</span>
    </span>
  )
}

// One strip of the pair with its name over it. The name sits in the bottom corner because
// the hover readout runs along the top, and over the wave so it adds no height.
function NamedStrip({
  name,
  color,
  fill,
  children,
}: {
  name: string
  color: string
  fill: boolean
  children: React.ReactNode
}): React.JSX.Element {
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset is for form controls; this names a drawing.
    <div
      role="group"
      aria-label={name}
      className={`relative min-w-0 ${fill ? 'flex min-h-0 flex-col' : ''}`}
    >
      {children}
      <span className="pointer-events-none absolute bottom-1 left-1 max-w-[calc(100%-0.5rem)] rounded bg-[var(--color-panel-2)] px-1.5 py-0.5">
        <WaveName name={name} color={color} />
      </span>
    </div>
  )
}

// Audacity-style L/R lanes, offered for any stereo file. Where the view on screen draws no
// lanes it still works to undo a split, whose height stays on, but not to start one. A mono
// file has no button, only its room. With nothing to do it is only aria-disabled: undoing a
// split under a preview gets it there, and a native disabled would drop the focus that is on it.
function SplitToggle({
  stereo,
  lanes,
  split,
  onToggle,
}: {
  stereo: boolean
  // Whether the view on screen can draw the lanes.
  lanes: boolean
  split: boolean
  onToggle: () => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const idle = !lanes && !split
  return (
    <span className="flex h-5 w-5 shrink-0">
      {stereo && (
        <button
          type="button"
          data-testid="waveform-split"
          aria-label={tr('editor.waveformSplit')}
          aria-pressed={split}
          aria-disabled={idle || undefined}
          onClick={idle ? undefined : onToggle}
          className={`press flex h-5 w-5 items-center justify-center rounded aria-disabled:opacity-40 aria-disabled:hover:text-fg-dim ${
            split ? 'bg-[var(--color-panel-2)] text-fg' : 'text-fg-dim hover:text-fg'
          }`}
        >
          <Rows2 className="h-3 w-3" aria-hidden="true" />
        </button>
      )}
    </span>
  )
}

function waveHeight(fill: boolean, split: boolean): string {
  return fill ? 'h-full' : split ? 'h-36' : 'h-24'
}

export function Strip({
  wave,
  loading,
  color,
  clipDb,
  gainDb = 0,
  limitDb,
  marks = true,
  split = false,
  raster = CANVAS_W,
  zoom = 1,
  onZoomChange,
  inputPath,
  onViewChange,
  fill = false,
  trimShade,
  scrollerRef,
  children,
}: StripData & {
  color: string
  clipDb?: number
  // The gain the wave is drawn with. A change is animated; the hover readout quotes the
  // settled level from the start.
  gainDb?: number
  // The preview's limiter line: bars clamp to it, what it holds back paints red at their
  // tips, and the untouched wave is traced over the result.
  limitDb?: number
  // The legend toggle: false keeps the limiter clamp but paints no red.
  marks?: boolean
  // Audacity-style stacked L/R lanes, one per decoded channel — only honored when
  // the wave actually carries channel lanes and no preview is up, since the prediction is
  // mono. The strip is taller whenever it is on, lanes or not, so its height only ever
  // changes from the toggle.
  split?: boolean
  raster?: number
  // rekordbox-style stretch factor: the strip grows to zoom× the panel width inside
  // a horizontal scroller. Still the same decoded buckets, just drawn wider.
  zoom?: number
  // Enables trackpad pinch (and ⌘/Ctrl+wheel) zoom over the strip, anchored at the
  // cursor: the spot under the pointer stays put, DAW-style, instead of the view
  // re-centering. The parent owns the zoom state, so the strip only reports.
  onZoomChange?: (zoom: number) => void
  // Enables the deep zoom's windowed re-decode: past ×8 the visible slice of THIS
  // file is decoded at full fidelity onto a viewport canvas instead of stretching
  // the 8192 overview buckets into blocks. Absent, deep zoom just magnifies.
  inputPath?: string
  // Reports the visible slice (0..1 fractions of the track) the strip already
  // tracks for its deep zoom, so an overlay can render only what shows.
  onViewChange?: (view: { from: number; to: number }) => void
  // Takes the height its column has left, for a maximized section.
  fill?: boolean
  // The silence trim staged elsewhere, as fractions of the track (0..1) cut off
  // the head and tail. Dimmed rather than clipped: the wave stays whole so a
  // section that anchors times to the ORIGINAL file doesn't jump
  // its grid every time the trim moves, while the user still sees which audio
  // the export drops. Same shade the trim section's own lanes use.
  trimShade?: { startFrac?: number; endFrac?: number }
  // The horizontal scroller itself, for a section that moves the view on its own
  // (a hand drag, an overview, following the playhead) rather than through the strip.
  scrollerRef?: React.RefObject<HTMLDivElement | null>
  // Overlay rendered inside the zoomed strip, so children positioned by percent
  // (the trim section's shades and handles) track the wave through zoom and scroll.
  children?: React.ReactNode
}): React.JSX.Element {
  const { i18n } = useTranslation()
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const hiResRef = useRef<HTMLCanvasElement>(null)
  const handoff = useSkeletonHandoff(loading, !loading && !!wave)
  const outlineColor = `rgba(${useThemeRgb('--color-fg')}, 0.75)`
  const deepZoom = zoom > HIRES_MIN_ZOOM
  // At once in the deep zoom: over a few peaks filling the panel the change is a blur, and the
  // detail canvas could only take over once it had ended.
  const shownGainDb = useAnimatedNumber(gainDb, deepZoom ? 0 : GAIN_MS)
  const clipColor = `rgba(${useThemeRgb('--color-danger')}, 0.95)`
  // The deep zoom's real detail: past ×8, re-decode the visible window of this
  // file at full fidelity and draw it on the viewport canvas below. Skipped for
  // the composed views (split lanes, the preview) — those stay on the
  // stretched overview, and their work happens at shallow zoom anyway. Declared
  // up here because the base-draw effect below reads it: past the raster cap the
  // base cannot draw the wave right, so it draws nothing at all.
  const hiResWindow = !!inputPath && !!wave && deepZoom && !split
  // The preview draws the overview, but has the window decoded so that taking the option off
  // finds the detail ready.
  const hiResActive = hiResWindow && limitDb === undefined
  const scrollRef = useRef<HTMLDivElement>(null)
  const box = useBoxRaster(scrollRef, fill)
  // Splitting halves each channel's room, so a strip of fixed height grows by half in return:
  // every lane keeps roughly the mono wave's readable height, like Audacity's rows.
  const canvasH = box?.height ?? (split ? CANVAS_H * 1.5 : CANVAS_H)
  const canvasW = Math.min(
    hiResActive ? BASE_RASTER_HIRES_CAP : fill ? FILL_RASTER_MAX : BASE_RASTER_MAX,
    Math.round((box?.width ?? raster) * zoom),
  )
  // The cursor's position over the strip, as a 0..1 ratio (for the bucket/time math)
  // plus the raw x (for the readout's placement). Null while the pointer is away.
  const [hover, setHover] = useState<{ x: number; ratio: number } | null>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: the canvas size only feeds its attributes in JSX, but changing those wipes the bitmap — the effect must re-run to redraw at the new raster or the strip goes blank.
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !wave) return
    // Coalesced to one repaint per frame, the same shape as the scroll handler below.
    // A trackpad pinch drives `zoom` continuously — far faster than the screen
    // repaints — and this body is ~16k canvas operations over 8192 buckets, so an
    // unthrottled redraw spends the whole gesture painting frames nobody sees. The
    // zoom state itself stays synchronous: the label and the scroller geometry follow
    // the fingers, only the bitmap waits for the frame.
    let frame = 0
    const paint = (): void => {
      frame = 0
      draw()
    }
    const draw = (): void => {
      // Past the raster cap the base bitmap is stretched over a box many times
      // wider (×128 puts 32 640 px of pixels under 20 000+ px of CSS), which
      // smears every bar into a solid block — the "deformed wave" seen while
      // navigating, before the hi-res window lands over it. So once the viewport
      // canvas is covering the lane, the base stays EMPTY: it still lays the lane
      // out and paints the field, but it never draws a wave it cannot draw right.
      if (hiResActive) {
        canvas.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height)
        return
      }
      // Scaled here and not in the props, so a moving gain costs one repaint per frame and
      // no new wave for React to compare. With no limiter to clamp it, a wave on its way
      // back to the original must not spill out of its lane.
      const gain = 10 ** (shownGainDb / 20)
      const scaled = (values: number[]): number[] =>
        gain === 1
          ? values
          : values.map((v) => (limitDb === undefined ? Math.min(1, v * gain) : v * gain))
      // With no dB line dialed in, the red marks come from the decoder's true-clipping
      // flags — drawWaveform only consults them when clipDb/limitDb are absent.
      const lanes =
        split && limitDb === undefined && wave.channels?.length === 2 ? wave.channels : null
      if (lanes) {
        // Each lane is that channel's own envelope and clip flags, so a clip living
        // in one channel only reads there — same as Audacity's two rows.
        lanes.forEach((lane, i) => {
          drawWaveform(canvas, scaled(lane.peaks), {
            color,
            clipColor,
            clipDb,
            clipped: lane.clipped,
            marks,
            clear: i === 0,
            lane: { index: i, count: lanes.length },
          })
        })
      } else {
        drawWaveform(canvas, scaled(wave.peaks), {
          color,
          clipColor,
          clipDb,
          clipped: wave.clipped,
          limitDb,
          limitMarks: 'tip',
          marks,
          // A decode cached before the RMS layer existed carries peaks alone.
          rms: wave.rms && scaled(wave.rms),
        })
        // On the whole window the strip over it already shows the source, and around every bar
        // of a whole song the outline is only noise.
        if (limitDb !== undefined && (!fill || zoom > 1))
          drawOutline(canvas, wave.peaks, outlineColor)
      }
    }
    frame = requestAnimationFrame(paint)
    return () => {
      if (frame !== 0) cancelAnimationFrame(frame)
    }
  }, [
    wave,
    color,
    outlineColor,
    clipColor,
    clipDb,
    shownGainDb,
    limitDb,
    marks,
    split,
    canvasW,
    canvasH,
    hiResActive,
  ])
  // A zoom step re-anchors the scroller so the spot the user is working on stays
  // put: at the cursor for a pinch/wheel zoom (anchorRef, set by the handler
  // below), at the middle for a button step — zooming must never teleport the
  // view away from the clip or cut being inspected.
  const prevZoom = useRef(zoom)
  const anchorRef = useRef<{ ratio: number; viewX: number } | null>(null)
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el || prevZoom.current === zoom) return
    const factor = zoom / prevZoom.current
    prevZoom.current = zoom
    const anchor = anchorRef.current
    anchorRef.current = null
    if (anchor) {
      el.scrollLeft = Math.max(0, anchor.ratio * el.clientWidth * zoom - anchor.viewX)
      return
    }
    const center = el.scrollLeft + el.clientWidth / 2
    el.scrollLeft = Math.max(0, center * factor - el.clientWidth / 2)
  }, [zoom])
  // Trackpad pinch (ctrlKey wheel) and ⌘+wheel zoom the strip continuously,
  // anchored under the cursor. A native non-passive listener because React binds
  // onWheel passively at the root, which silently ignores the preventDefault that
  // keeps the pinch from zooming the whole window.
  const zoomRef = useRef(zoom)
  zoomRef.current = zoom
  useEffect(() => {
    const el = scrollRef.current
    if (!el || !onZoomChange) return
    const onWheel = (e: WheelEvent): void => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      const current = zoomRef.current
      const next = Math.min(ZOOM_MAX, Math.max(1, current * Math.exp(-e.deltaY * 0.01)))
      if (next === current) return
      const rect = el.getBoundingClientRect()
      const viewX = e.clientX - rect.left
      anchorRef.current = {
        ratio: rect.width === 0 ? 0 : (el.scrollLeft + viewX) / (rect.width * current),
        viewX,
      }
      onZoomChange(next)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [onZoomChange])
  // The visible slice of the strip, as 0..1 fractions of the track — what the deep
  // zoom's viewport canvas draws and what the windowed re-decode is asked for.
  // rAF-throttled off the native scroll so a flick costs one state write per frame.
  const [view, setView] = useState({ from: 0, to: 1 })
  // Handed out through a ref so an inline callback prop never re-runs the effect.
  const onViewChangeRef = useRef(onViewChange)
  onViewChangeRef.current = onViewChange
  useEffect(() => {
    onViewChangeRef.current?.(view)
  }, [view])
  // biome-ignore lint/correctness/useExhaustiveDependencies: zoom isn't read inside, but a zoom step at scrollLeft 0 fires no scroll event — the effect must re-run to recompute the shrunken view.
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    let frame = 0
    const update = (): void => {
      frame = 0
      const total = el.scrollWidth
      if (total === 0) return
      const from = el.scrollLeft / total
      const to = (el.scrollLeft + el.clientWidth) / total
      setView((v) => (v.from === from && v.to === to ? v : { from, to }))
    }
    const onScroll = (): void => {
      if (frame === 0) frame = requestAnimationFrame(update)
    }
    update()
    el.addEventListener('scroll', onScroll, { passive: true })
    // A change of width keeps the scroll in pixels and fires no scroll event, but it shows
    // another stretch of the song.
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(onScroll)
    ro?.observe(el)
    return () => {
      el.removeEventListener('scroll', onScroll)
      ro?.disconnect()
      if (frame !== 0) cancelAnimationFrame(frame)
    }
  }, [zoom])
  const win = hiResWindow
    ? windowFor(wave.durationSec, view.from, zoom)
    : { startSec: 0, durSec: 0 }
  // Fetch only once the window RESTS: a fast scrub churns through quantized
  // windows faster than ffmpeg decodes them, and enqueueing every intermediate
  // one left the queue playing catch-up for seconds after release. While the
  // fetch waits, the draw below falls back to
  // the coarse overview slice, so the strip stays live — just soft.
  const { startSec: winStart, durSec: winDur } = win
  const [settledWin, setSettledWin] = useState(win)
  useEffect(() => {
    const id = setTimeout(() => {
      setSettledWin((prev) =>
        prev.startSec === winStart && prev.durSec === winDur
          ? prev
          : { startSec: winStart, durSec: winDur },
      )
      // Short: the window request is what makes a fast move show the field for a
      // moment, so it must chase the view closely. Long enough that a fling still
      // coalesces its frames into one decode.
    }, 40)
    return () => clearTimeout(id)
  }, [winStart, winDur])
  const { data: hiRes } = useWaveformWindow(
    inputPath,
    settledWin.startSec,
    settledWin.durSec,
    hiResWindow && settledWin.durSec > 0,
  )
  // biome-ignore lint/correctness/useExhaustiveDependencies: canvasH only feeds the canvas height attribute in JSX, but changing that attribute wipes the bitmap — the effect must re-run to redraw at the new height.
  useEffect(() => {
    const canvas = hiResRef.current
    if (!canvas || !hiResActive || !wave) return
    // Sizing the bitmap is the whole ballgame: a raster smaller than the CSS box
    // it is stretched over scales every bar up, and THAT is the "deformed/fat
    // wave" — during playback (the box is one viewport) and, worse, on a fast
    // move (the box becomes the whole cached window, three viewports wide). So
    // the bitmap is sized per pass, from the box this very draw will occupy.
    const panelPx = scrollRef.current?.clientWidth ?? 0
    const sizeFor = (boxPx: number): void => {
      if (boxPx <= 0) return
      const target = Math.min(
        8192,
        Math.max(600, Math.round(boxPx * (window.devicePixelRatio || 1))),
      )
      if (canvas.width !== target) canvas.width = target
    }
    // Only ever draw a window that actually covers the view. The overview slice
    // is NOT a usable stand-in at this depth — at ×128 it hands four buckets to a
    // 1300 px canvas, and those stretch into the blocky "deformed wave" a fast
    // move used to leave behind. So while the decode is catching up, the canvas
    // keeps the last good window's pixels and simply parks over the stretch it
    // still describes: the wave slides with the view (correct, just not yet
    // re-cut for the new edges) instead of flashing blocks.
    const dur = wave.durationSec
    const covers =
      hiRes &&
      hiRes.durSec > 0 &&
      hiRes.startSec / dur <= view.from + 1e-6 &&
      (hiRes.startSec + hiRes.durSec) / dur >= view.to - 1e-6
    if (!hiRes || hiRes.durSec <= 0) return
    const winFrom = hiRes.startSec / dur
    const winSpan = hiRes.durSec / dur
    if (covers) {
      sizeFor(panelPx)
      drawWaveform(canvas, hiRes.peaks, {
        color,
        clipColor,
        clipDb,
        marks,
        rms: hiRes.rms,
        window: {
          from: (view.from - winFrom) / winSpan,
          to: (view.to - winFrom) / winSpan,
        },
      })
      // Position and pixels move as one: the canvas sits at the very window it
      // just drew, in strip percentages, so scrolling can never shear it off the
      // overlays.
      canvas.style.left = `${view.from * 100}%`
      canvas.style.width = `${(view.to - view.from) * 100}%`
      return
    }
    // Outrun: redraw the whole cached window at its own resolution and let it sit
    // where it belongs on the strip — the view has moved off it, so part of the
    // lane shows the empty field until the new window lands, which reads as
    // "loading", not as a broken wave.
    // The cached window spans winSpan of the strip; at this zoom that is
    // (winSpan × zoom) panels wide — the bitmap must match, or the bars stretch.
    sizeFor(panelPx * winSpan * zoom)
    drawWaveform(canvas, hiRes.peaks, { color, clipColor, clipDb, marks, rms: hiRes.rms })
    canvas.style.left = `${winFrom * 100}%`
    canvas.style.width = `${winSpan * 100}%`
  }, [hiResActive, hiRes, view, wave, color, clipColor, clipDb, marks, canvasH, raster, zoom])
  const readout = ((): { time: string; db: string; over: boolean } | null => {
    if (!hover || !wave || wave.peaks.length === 0) return null
    const idx = Math.min(wave.peaks.length - 1, Math.floor(hover.ratio * wave.peaks.length))
    const amp = wave.peaks[idx] * 10 ** (gainDb / 20)
    const markDb = limitDb ?? clipDb
    // The displayed level honors the preview's limiter, like the drawn bar does.
    const shown = limitDb !== undefined ? Math.min(amp, 10 ** (limitDb / 20)) : amp
    return {
      time: formatTime(hover.ratio * wave.durationSec),
      db: formatDb(shown > 0 ? 20 * Math.log10(shown) : Number.NEGATIVE_INFINITY, i18n.language),
      over:
        markDb !== undefined ? amp > 10 ** (markDb / 20) : marks && wave.clipped?.[idx] === true,
    }
  })()
  return (
    // overflow-y stays hidden in both states: anything poking past the strip's height
    // (the hover chip at an edge) must be clipped, never grow a vertical scrollbar
    // that jiggles the wave under the cursor.
    <div
      ref={(el) => {
        scrollRef.current = el
        if (scrollerRef) scrollerRef.current = el
      }}
      data-testid="waveform-scroller"
      data-fill={fill || undefined}
      // w-full + min-w-0 + contain pin the scroller to its column's width and isolate its
      // layout, so the zoom×100% strip inside can only ever scroll — it can never push the
      // scroller wide and spill the wave across the app, not even for the one frame an
      // auto-match re-render resettles the layout in.
      className={`scrollbar-none w-full min-w-0 [contain:layout_paint] overflow-y-hidden rounded-lg bg-[var(--color-field)] ${fill ? 'min-h-0 flex-1' : ''} ${
        zoom > 1 ? 'overflow-x-auto' : 'overflow-x-hidden'
      }`}
    >
      <div
        data-testid="waveform-strip"
        className={`relative ${fill ? 'h-full' : ''}`}
        style={{ width: `${zoom * 100}%` }}
        {...handoff}
        onPointerMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect()
          if (rect.width === 0 || !wave) return
          const x = Math.min(rect.width, Math.max(0, e.clientX - rect.left))
          setHover({ x, ratio: x / rect.width })
        }}
        onPointerLeave={() => setHover(null)}
      >
        <canvas
          ref={canvasRef}
          width={canvasW}
          height={canvasH}
          className={`block w-full rounded-lg ${waveHeight(fill, split)}`}
        />
        {/* The deep zoom's detail canvas: absolutely positioned IN CONTENT
            coordinates at the exact window it depicts (left/width are set in the
            same effect that draws, so position and pixels commit together) — the
            capped base raster underneath goes blurry past ~×27, but this covers
            where the eye is. It used to be viewport-sticky and redrawn per scroll
            frame, which lagged any natively-scrolling overlay (a ruler, say) by a
            frame mid-drag; anchored to the content it scrolls in lockstep and
            a fast fling just shows the coarse base at the edges until the next
            redraw. Pointer events pass through so scrub/hover stay the strip's. */}
        {hiResActive && (
          <canvas
            ref={hiResRef}
            data-testid="waveform-hires"
            width={2400}
            height={canvasH}
            className={`pointer-events-none absolute top-0 left-0 block rounded-lg bg-[var(--color-field)] ${waveHeight(fill, false)}`}
            style={{ width: `${100 / zoom}%` }}
          />
        )}
        {loading && <WaveformSkeleton testid="waveform-compare-loading" />}
        {/* The dropped-audio shade: the head and tail the staged trim cuts, dimmed
            over the wave rather than removed from it. Percent-positioned like the
            ruler, so they track the wave through zoom and scroll. */}
        {trimShade && !loading && (trimShade.startFrac ?? 0) > 0 && (
          <span
            data-testid="waveform-trim-shade-start"
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-0 z-10 rounded-l-lg bg-[var(--color-panel)]/70"
            style={{ width: `${(trimShade.startFrac ?? 0) * 100}%` }}
          />
        )}
        {trimShade && !loading && (trimShade.endFrac ?? 0) > 0 && (
          <span
            data-testid="waveform-trim-shade-end"
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 right-0 z-10 rounded-r-lg bg-[var(--color-panel)]/70"
            style={{ width: `${(trimShade.endFrac ?? 0) * 100}%` }}
          />
        )}
        {/* The ruler appears with the zoom: at ×1 the strip is an overview and ticks
            are clutter, but zoomed in, "where am I in the track" needs answering
            without dragging the hover chip around. Percent-positioned, so the ticks
            ride the zoomed width and scroll with the wave. */}
        {zoom > 1 && wave && (
          <div
            data-testid="waveform-ruler"
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0"
          >
            {timeTicks(wave.durationSec, zoom).map((t) => (
              <span key={t.sec} className="absolute bottom-0" style={{ left: `${t.pct}%` }}>
                {/* Both the tick and its label carry the halo: over a loud passage the
                    hairline vanished into the bars just as the digits did, and a scale
                    whose marks you cannot see is not a scale. */}
                <span className="wave-tick absolute bottom-0 h-2.5 w-px bg-fg-muted" />
                <span className="wave-label absolute bottom-0.5 pl-1 font-medium leading-none tabular-nums text-fg">
                  {t.label}
                </span>
              </span>
            ))}
          </div>
        )}
        {readout && hover && (
          <>
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 w-px bg-fg/40"
              style={{ left: hover.x }}
            />
            {/* Inside the strip, not above it: the scroller clips vertical overflow
                when zoomed. */}
            <span
              data-testid="waveform-hover"
              // whitespace-nowrap keeps the chip one line at the strip's edges: an
              // absolute element squeezed against its container's right edge wraps,
              // grows taller than the strip, and used to force a vertical scrollbar.
              className={`pointer-events-none absolute top-1 whitespace-nowrap rounded border border-[var(--color-line)] bg-[var(--color-panel-2)] px-1.5 py-0.5 text-label tabular-nums ${
                readout.over ? 'text-danger' : 'text-fg-muted'
              }`}
              style={{
                left: hover.x,
                transform: `translateX(${hover.ratio > 0.85 ? 'calc(-100% - 6px)' : '6px'})`,
              }}
            >
              {readout.time} · {readout.db} dB
            </span>
          </>
        )}
        {children}
      </div>
    </div>
  )
}

// Shown only when the wave actually pokes over the ceiling: it names the dB line the red
// marks stand for, so the color isn't a mystery — and a clean track never warns. It doubles
// as the switch for the marks: a busy vinyl rip can paint mostly red, so a click hides them,
// another brings them back, and the dot stays either way. It is the word of the peak figure.
function ClippedFlag({
  count,
  clipDb,
  active,
  onToggle,
  word,
}: {
  count: number
  // The ceiling the marks measure against; absent, the marks are the decoder's
  // true-clipping flags instead.
  clipDb?: number
  active: boolean
  onToggle: () => void
  word: string
}): React.JSX.Element {
  const { t: tr, i18n } = useTranslation()
  if (count === 0) return <>{word}</>
  // When the marks mean digital clipping (the decoder's flags, or the peak preview's 0 dBFS
  // line) call it what Audacity calls it: "Peaks over -0.0 dB" says nothing. A real ceiling
  // keeps its dB figure.
  const name =
    clipDb === undefined || clipDb >= 0
      ? tr('editor.waveformClipping')
      : tr('editor.waveformClipped', { db: formatDb(clipDb, i18n.language) })
  return (
    <button
      type="button"
      data-testid="waveform-clipped"
      aria-label={`${word}. ${name}`}
      aria-pressed={active}
      onClick={onToggle}
      // Shown even while the line has no figures: the red on the wave is already there.
      className={`press visible relative after:absolute after:-inset-1 after:content-[''] ${active ? 'text-danger' : ''}`}
    >
      {/* Out of the flow, in the gap before the word, so its coming moves no figure. */}
      <span
        aria-hidden="true"
        className={`absolute top-1/2 -left-[9px] h-1.5 w-1.5 -translate-y-1/2 rounded-full ${active ? 'bg-[var(--color-danger)]' : 'bg-[var(--color-line-strong)]'}`}
      />
      {word}
      <Tooltip label={name} />
    </button>
  )
}

// GitHub-style image diff: both envelopes on one canvas, the source behind in grey
// and the converted file over it in blue. On barely-changed audio the two cover
// each other, so an onion-skin fade slider crossfades the blue layer — scrubbing it
// makes the difference move, which the eye catches where a static blend can't.
function OverlayStrip({
  before,
  after,
  fade,
  split,
  fill,
}: {
  before: StripData
  after: StripData
  fade: number
  // It draws no lanes, but keeps their height: only the split toggle may change it.
  split: boolean
  fill: boolean
}): React.JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const boxRef = useRef<HTMLDivElement>(null)
  const box = useBoxRaster(boxRef, fill)
  const canvasW = box?.width ?? OVERLAY_W
  const canvasH = box?.height ?? (split ? CANVAS_H * 1.5 : CANVAS_H)
  const colors = useWaveColors()
  const handoff = useSkeletonHandoff(before.loading || after.loading, !!before.wave && !!after.wave)
  const accent = useThemeRgb('--color-accent')
  // biome-ignore lint/correctness/useExhaustiveDependencies: the canvas size only feeds its attributes in JSX, but changing those wipes the bitmap — the effect must re-run to redraw it.
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !before.wave || !after.wave) return
    drawWaveform(canvas, before.wave.peaks, { color: colors.before, rms: before.wave.rms })
    drawWaveform(canvas, after.wave.peaks, {
      color: `rgba(${accent}, ${(0.9 * fade).toFixed(3)})`,
      rms: after.wave.rms,
      clear: false,
    })
  }, [before.wave, after.wave, fade, canvasW, canvasH, colors.before, accent])
  return (
    <div data-testid="waveform-overlay" className={fill ? FULL_COLUMN : undefined}>
      <div
        ref={boxRef}
        className={`relative rounded-lg bg-[var(--color-field)] ${fill ? 'min-h-0 flex-1' : ''}`}
      >
        <canvas
          ref={canvasRef}
          data-testid="waveform-overlay-canvas"
          {...handoff}
          width={canvasW}
          height={canvasH}
          className={`block w-full rounded-lg ${waveHeight(fill, split)}`}
        />
        {(before.loading || after.loading) && (
          <WaveformSkeleton testid="waveform-compare-loading" />
        )}
      </div>
    </div>
  )
}

// The source's wave alone, for before a conversion exists: the same strip, figures
// and clip marks as the comparison, so the normalization controls are tuned against
// what the file actually looks like instead of blind. With Loudness or Peak dialed in
// it goes one further: the wave becomes the predicted post-normalization envelope, with
// the original traced over it — a preview of the dials' outcome.
export function WaveformSolo({
  inputPath,
  enabled,
  clipDb,
  normalize,
  trimShade,
  trim,
  durationSec,
  splitState,
  toolsSlot,
  full,
}: {
  inputPath: string
  enabled: boolean
  // The active mode's ceiling; absent (normalization off), the red marks are the
  // decoder's true-clipping flags instead of any envelope threshold.
  clipDb?: number
  normalize: NormalizeConfig
  // The staged trim's dropped head/tail, dimmed over the wave (same as the other
  // sections) so the loudness view shows which audio the export leaves out.
  trimShade?: { startFrac?: number; endFrac?: number }
  // The same cut in seconds, for the figures and marks: what it drops is not converted.
  trim?: TrimRange
  durationSec?: number
  // Held by a parent that swaps this for the before/after pair, so the swap keeps the height.
  splitState?: SplitState
  // Where the controls over how the wave is seen go: the title strip, or the foot of the
  // whole window.
  toolsSlot: HTMLElement | null
  full?: FullWindow
}): React.JSX.Element {
  const { t: tr, i18n } = useTranslation()
  const colors = useWaveColors()
  const source = useStripData(inputPath, enabled)
  // Where the conversion will actually land, not the dials: whenever the target is reachable
  // linearly, the peak lands well below the ceiling (Broadcast −23 on a hot master peaks at
  // −12.4 dBTP, not at −1.0).
  const before = measuredLevel(source.loudness)
  const levels = useConversionLevels(inputPath, source.loudness, enabled, trim, durationSec)
  const after =
    normalize.mode === 'none' || !source.loudness ? before : predictNormalized(normalize, levels)
  // The clip marks' switch (the ClippedFlag legend). Per-mount state: a track flip
  // remounts the editor, and marks defaulting back on is the safe reading.
  const [marks, setMarks] = useState(true)
  // rekordbox-style zoom over the strip, ×1..×8 in doublings. Per-mount too: a new
  // track starts at the full-width overview.
  const [zoom, setZoom] = useState(1)
  const scrollerRef = useRef<HTMLDivElement>(null)
  const [view, setView] = useState({ from: 0, to: 1 })
  // The split L/R view. Per-mount like the rest: the mono overview is the default
  // reading and a track flip starts back there.
  const ownSplit = useState(false)
  const [split, setSplit] = splitState ?? ownSplit
  const preview = useMemo(
    () => (source.wave ? previewPeaks(source.wave.peaks, normalize, levels) : null),
    [source.wave, normalize, levels],
  )
  // Until the preview is there the wave on screen is the original, whose own peaks say nothing
  // of the option picked: marked against its ceiling, they would go as soon as they were read.
  const awaiting = normalize.mode !== 'none' && !preview && source.loudness !== null
  // Memoized because it walks all 8192 buckets, and this renders on every keystroke in the
  // normalize controls.
  const clipped = useMemo(() => {
    if (!source.wave || awaiting) return 0
    if (preview)
      return clippedCount(bucketsIn(preview.peaks, keptPart(trim, durationSec)), preview.limitDb)
    if (clipDb !== undefined) return clippedCount(source.wave.peaks, clipDb)
    return source.wave.clipped?.filter(Boolean).length ?? 0
  }, [source.wave, awaiting, preview, clipDb, trim, durationSec])
  const controls = (
    <>
      <SplitToggle
        stereo={source.wave?.channels?.length === 2}
        lanes={!preview}
        split={split}
        onToggle={() => setSplit((s) => !s)}
      />
      {/* In the narrowest editor it left the section without a title; the pinch still zooms. */}
      <span className={full ? 'flex' : 'flex @max-[18rem]:hidden'}>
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
      </span>
    </>
  )
  return (
    <div data-testid="waveform-solo" className={full ? FULL_COLUMN : undefined}>
      {toolsSlot && createPortal(controls, toolsSlot)}
      <WaveSlot
        before={before}
        after={after}
        full={full}
        predicted={normalize.mode !== 'none'}
        // The dot appears while the dialed values push peaks over the red line (the loudness
        // ceiling, or digital clipping for peak mode): dial back until it goes, and the
        // optimal value found itself.
        peakLabel={
          <ClippedFlag
            count={clipped}
            clipDb={preview ? preview.limitDb : clipDb}
            active={marks}
            onToggle={() => setMarks((m) => !m)}
            word={tr('editor.loudnessPeakLabel')}
          />
        }
      >
        {full && (
          // Its height is there before the wave, which would otherwise shrink as it lands.
          <div className="h-10 shrink-0 rounded-lg bg-[var(--color-field)]">
            {source.wave && (
              <WaveOverview
                testid="normalize-overview"
                tall
                wave={source.wave}
                color={colors.after}
                views={[view]}
                onPan={(from) => {
                  const el = scrollerRef.current
                  if (el)
                    el.scrollLeft = Math.min(
                      el.scrollWidth - el.clientWidth,
                      Math.max(0, from * el.scrollWidth),
                    )
                }}
                name={preview ? tr('editor.waveformBefore') : undefined}
              />
            )}
          </div>
        )}
        <Strip
          {...source}
          fill={full !== undefined}
          scrollerRef={scrollerRef}
          onViewChange={full && setView}
          color={colors.after}
          clipDb={clipDb}
          gainDb={preview?.gainDb}
          limitDb={preview?.limitDb}
          marks={marks && !awaiting}
          split={split}
          raster={OVERLAY_W}
          zoom={zoom}
          onZoomChange={setZoom}
          inputPath={inputPath}
          trimShade={trimShade}
        />
      </WaveSlot>
    </div>
  )
}

// The source and converted files compared — side by side or overlaid, the measured
// figures of both staying up in either view.
export function WaveformCompare({
  inputPath,
  outputPath,
  enabled,
  clipDb,
  splitState,
  viewState: [view, setView],
  toolsSlot,
  fadeSlot,
  full,
}: {
  inputPath: string
  outputPath: string
  enabled: boolean
  clipDb?: number
  // Held by a parent that swaps this for the preview, so the swap keeps the height.
  splitState?: SplitState
  // Held by the parent, whose sentence makes room for the fade of the overlaid view.
  viewState: CompareViewState
  toolsSlot: HTMLElement | null
  fadeSlot: HTMLElement | null
  full?: FullWindow
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const colors = useWaveColors()
  // Split L/R lanes for the side-by-side strips. Not offered overlaid: that view
  // already stacks two envelopes, and four lanes would be unreadable.
  const ownSplit = useState(false)
  const [split, setSplit] = splitState ?? ownSplit
  const [fade, setFade] = useState(0.5)
  const before = useStripData(inputPath, enabled)
  const after = useStripData(outputPath, enabled)
  const viewButton = (id: CompareView, label: string, Icon: typeof Columns2): React.JSX.Element => (
    <button
      type="button"
      data-testid={`waveform-view-${id}`}
      aria-label={label}
      aria-pressed={view === id}
      onClick={() => setView(id)}
      className={`press group relative flex h-5 w-6 items-center justify-center rounded ${
        view === id ? 'bg-[var(--color-panel-2)] text-fg' : 'text-fg-dim hover:text-fg'
      }`}
    >
      <Icon className="h-3 w-3" aria-hidden="true" />
      <Tooltip label={label} align="end" />
    </button>
  )
  const fader = (
    <div className="flex min-w-0 items-center gap-2">
      <WaveName name={tr('editor.waveformBefore')} color={colors.before} />
      <input
        type="range"
        data-testid="waveform-overlay-fade"
        aria-label={tr('editor.waveformFade')}
        aria-valuetext={tr('normalize.fadeValue', { pct: Math.round(fade * 100) })}
        min={0}
        max={1}
        step={0.01}
        value={fade}
        onChange={(e) => setFade(Number(e.target.value))}
        className="player-volume-range h-1 w-32 shrink-0 cursor-pointer"
      />
      <WaveName name={tr('editor.waveformAfter')} color={colors.after} />
    </div>
  )
  const controls = (
    <>
      <SplitToggle
        stereo={before.wave?.channels?.length === 2 || after.wave?.channels?.length === 2}
        lanes={view === 'side'}
        split={split}
        onToggle={() => setSplit((s) => !s)}
      />
      <div className="flex shrink-0 gap-0.5 rounded-md bg-[var(--color-field)] p-0.5">
        {viewButton('side', tr('editor.waveformViewSide'), Columns2)}
        {viewButton('overlay', tr('editor.waveformViewOverlay'), Layers2)}
      </div>
    </>
  )
  return (
    <div data-testid="waveform-compare" className={full ? FULL_COLUMN : undefined}>
      {toolsSlot && createPortal(controls, toolsSlot)}
      {fadeSlot && view === 'overlay' && createPortal(fader, fadeSlot)}
      <WaveSlot
        before={measuredLevel(before.loudness)}
        after={measuredLevel(after.loudness)}
        full={full}
      >
        {view === 'side' ? (
          <div
            data-testid="waveform-side"
            className={`grid grid-cols-2 gap-2 ${full ? 'min-h-0 flex-1' : ''}`}
          >
            <NamedStrip
              name={tr('editor.waveformBefore')}
              color={colors.before}
              fill={full !== undefined}
            >
              <Strip
                {...before}
                fill={full !== undefined}
                color={colors.before}
                clipDb={clipDb}
                split={split}
              />
            </NamedStrip>
            <NamedStrip
              name={tr('editor.waveformAfter')}
              color={colors.after}
              fill={full !== undefined}
            >
              <Strip
                {...after}
                fill={full !== undefined}
                color={colors.after}
                clipDb={clipDb}
                split={split}
              />
            </NamedStrip>
          </div>
        ) : (
          <OverlayStrip
            before={before}
            after={after}
            fade={fade}
            split={split}
            fill={full !== undefined}
          />
        )}
      </WaveSlot>
    </div>
  )
}
