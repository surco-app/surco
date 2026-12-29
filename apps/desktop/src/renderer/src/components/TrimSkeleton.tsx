import type React from 'react'
import { WaveformSkeleton } from './WaveformSkeleton'

// The placeholder for Silence Trim's two-lane layout while the wave decodes. It mirrors
// the real thing — a START and an END lane side by side (flex gap-8), each with its caption,
// a fixed-height wave and its own controls under it (nudge/time/nudge + audition/clear +
// zoom, as greyed pills) — so the lanes swap in without a layout jump. The single-block
// skeleton it replaces looked nothing like the split view it stood in for.

export const LANE_H = 96

// On the whole window the wave takes the height left over between its caption and its controls.
export function laneClass(fill: boolean): string {
  return `min-w-0 flex-1 ${fill ? 'flex flex-col' : ''}`
}
export function laneBoxClass(fill: boolean): string {
  return `relative rounded-lg bg-[var(--color-field)] ${fill ? 'min-h-0 flex-1' : 'h-24'}`
}
export function lanesClass(fill: boolean): string {
  return `flex gap-8 ${fill ? 'min-h-0 flex-1' : ''}`
}

// Shared with the real lanes, so the controls wrap at the same width in both.
export const LANE_CAPTION = 'mb-1 flex h-4 items-center'
export const LANE_CONTROLS = 'mt-1.5 flex flex-wrap items-center gap-1.5'
// As wide as the stepper at its longest figure (±0.05s): sized by the figure, a zoom could
// send it to another line and change the section's height.
export const LANE_ZOOM = 'flex w-27 shrink-0'

// A greyed stand-in for one of the lane's h-7 controls, sized to the real button widths.
function CtrlPill({ w }: { w: string }): React.JSX.Element {
  return (
    <span className={`h-7 ${w} shrink-0 skeleton-sweep rounded-md bg-[var(--color-panel-2)]`} />
  )
}

function LaneSkeleton({ side, fill }: { side: 'start' | 'end'; fill: boolean }): React.JSX.Element {
  return (
    <div className={laneClass(fill)}>
      <div className={LANE_CAPTION}>
        <span className="h-2.5 w-10 skeleton-sweep rounded bg-[var(--color-panel-2)]" />
      </div>
      <div className={laneBoxClass(fill)}>
        <WaveformSkeleton testid={`trim-loading-${side}`} />
      </div>
      <div data-testid={`trim-loading-controls-${side}`} className={LANE_CONTROLS}>
        <span className="flex shrink-0 gap-1.5">
          <CtrlPill w="w-5" />
          <CtrlPill w="w-[72px]" />
          <CtrlPill w="w-5" />
        </span>
        <span className="flex shrink-0 gap-1">
          <CtrlPill w="w-7" />
          <CtrlPill w="w-7" />
        </span>
        <span className={LANE_ZOOM}>
          <CtrlPill w="w-[102px]" />
        </span>
      </div>
    </div>
  )
}

export function TrimSkeleton({ fill = false }: { fill?: boolean }): React.JSX.Element {
  return (
    <div data-testid="trim-skeleton" className={lanesClass(fill)}>
      <LaneSkeleton side="start" fill={fill} />
      <LaneSkeleton side="end" fill={fill} />
    </div>
  )
}
