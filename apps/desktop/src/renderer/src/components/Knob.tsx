import type React from 'react'
import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { KILLED_DB, knobDb } from '../lib/mixTest'
import { formatFixed } from '../lib/numberFormat'

// Pixels of drag from one end of the knob to the other: a DJM knob turns in about a third
// of its travel per flick, and this keeps a short drag a small move.
const TRAVEL_PX = 160
const STEP = 0.05
// The knob turns 135° either side of the top, as a DJM's does.
const SWEEP = 135
const R = 13
const C = 15

const clamp = (v: number): number => Math.min(1, Math.max(0, v))

const pointAt = (deg: number, r: number): [number, number] => {
  const rad = (deg * Math.PI) / 180
  return [C + r * Math.sin(rad), C - r * Math.cos(rad)]
}

// The arc from the centre detent to where the knob points, so a boost and a cut read at a
// glance as which side of flat the band is.
function arcOf(deg: number): string {
  if (Math.abs(deg) < 0.5) return ''
  const [x, y] = pointAt(deg, R)
  return `M${C} ${C - R} A${R} ${R} 0 0 ${deg > 0 ? 1 : 0} ${x.toFixed(2)} ${y.toFixed(2)}`
}

// A volume has no flat in the middle: its arc grows from the bottom of its travel.
function arcFromStart(deg: number): string {
  const span = deg + SWEEP
  if (span < 0.5) return ''
  const [sx, sy] = pointAt(-SWEEP, R)
  const [x, y] = pointAt(deg, R)
  return `M${sx.toFixed(2)} ${sy.toFixed(2)} A${R} ${R} 0 ${span > 180 ? 1 : 0} 1 ${x.toFixed(2)} ${y.toFixed(2)}`
}

// An EQ or trim knob reads in dB and kills at its left end; one that is not a gain in dB
// reads out the words it is given, turns from where it is told and goes back to its rest.
type Reading =
  | { topDb: number; readout?: never; from?: never; rest?: never }
  | { topDb?: never; readout: string; from?: 'centre' | 'start'; rest?: number }

function signedDb(value: number, topDb: number, language: string): string {
  const db = knobDb(value, topDb)
  if (db <= KILLED_DB) return '−∞'
  return `${db > 0.05 ? '+' : db < -0.05 ? '−' : ''}${formatFixed(Math.abs(db), 1, language)}`
}

export function Knob({
  testid,
  label,
  name,
  value,
  topDb,
  readout,
  from = 'centre',
  rest = 0.5,
  size = 28,
  disabled = false,
  onChange,
}: Reading & {
  testid: string
  label: string
  name: string
  value: number
  size?: number
  // Dimmed by whoever owns it, for a control with nowhere to act: it keeps its place and size.
  disabled?: boolean
  onChange: (value: number) => void
}): React.JSX.Element {
  const { t: tr, i18n } = useTranslation()
  const drag = useRef<{ y: number; value: number } | null>(null)
  const deg = (value - 0.5) * 2 * SWEEP
  const [x, y] = pointAt(deg, R - 4)
  const cut = topDb !== undefined && value <= 0
  const valueText =
    topDb === undefined
      ? readout
      : tr('editor.matchingMixDb', { db: signedDb(value, topDb, i18n.language) })
  return (
    <div
      data-testid={testid}
      role="slider"
      tabIndex={0}
      aria-label={name}
      aria-valuemin={0}
      aria-valuemax={1}
      aria-valuenow={Math.round(value * 100) / 100}
      aria-valuetext={valueText}
      aria-disabled={disabled || undefined}
      data-cut={cut || undefined}
      onPointerDown={(e) => {
        if (disabled || e.button > 0) return
        e.currentTarget.setPointerCapture(e.pointerId)
        drag.current = { y: e.clientY, value }
      }}
      onPointerMove={(e) => {
        const grip = drag.current
        if (!disabled && grip) onChange(clamp(grip.value + (grip.y - e.clientY) / TRAVEL_PX))
      }}
      onPointerUp={() => {
        drag.current = null
      }}
      onPointerCancel={() => {
        drag.current = null
      }}
      onDoubleClick={() => {
        if (!disabled) onChange(rest)
      }}
      onKeyDown={(e) => {
        if (disabled) return
        const dir =
          e.key === 'ArrowUp' || e.key === 'ArrowRight'
            ? 1
            : e.key === 'ArrowDown' || e.key === 'ArrowLeft'
              ? -1
              : 0
        if (dir === 0) return
        e.preventDefault()
        e.stopPropagation()
        onChange(clamp(Math.round((value + dir * STEP) / STEP) * STEP))
      }}
      className="flex shrink-0 cursor-ns-resize touch-none select-none flex-col items-center gap-px rounded-md"
    >
      {/* The ring fills most of the box, so the 22 to 24 px the mixer asks for is the knob's own
          size and not its box's. */}
      <svg width={size} height={size} viewBox="0 0 30 30" aria-hidden="true">
        <circle
          cx={C}
          cy={C}
          r={R}
          strokeWidth="2"
          className={`fill-[var(--color-ink)] ${
            cut ? 'stroke-[var(--color-danger)]' : 'stroke-[var(--color-line-strong)]'
          }`}
        />
        <path
          d={from === 'start' ? arcFromStart(deg) : arcOf(deg)}
          fill="none"
          strokeWidth="2.5"
          strokeLinecap="round"
          className="stroke-[var(--color-accent)]"
        />
        <line
          x1={C}
          y1={C}
          x2={x.toFixed(2)}
          y2={y.toFixed(2)}
          strokeWidth="2"
          strokeLinecap="round"
          className={cut ? 'stroke-[var(--color-danger)]' : 'stroke-[var(--color-fg)]'}
        />
      </svg>
      <span
        aria-hidden="true"
        className={`text-label leading-none font-semibold tracking-[0.06em] uppercase ${
          cut ? 'text-[var(--color-danger)]' : 'text-fg-muted'
        }`}
      >
        {label}
      </span>
    </div>
  )
}
