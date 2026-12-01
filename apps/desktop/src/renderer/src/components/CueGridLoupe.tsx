import { useLayoutEffect, useRef } from 'react'
import { type DetailSource, paintWave, waveColumns } from '../lib/cueDetail'

export const LOUPE_WIDTH_PX = 168
export const LOUPE_HEIGHT_PX = 104
const LOUPE_HALF_SPAN_MS = 45
const LOUPE_WAVE_SPAN = 0.8

const LINE_COLOUR = {
  bar: 'var(--color-danger)',
  snapped: 'var(--color-good)',
  beat: 'var(--color-accent)',
} as const

export function CueGridLoupe({
  source,
  centreMs,
  lineMs,
  tone,
}: {
  source: DetailSource
  centreMs: number
  lineMs: number
  tone: 'bar' | 'snapped' | 'beat'
}): React.JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const fromMs = centreMs - LOUPE_HALF_SPAN_MS
  useLayoutEffect(() => {
    const canvas = canvasRef.current
    const g = canvas?.getContext('2d')
    if (!canvas || !g) return
    const dpr = window.devicePixelRatio || 1
    canvas.width = Math.round(LOUPE_WIDTH_PX * dpr)
    canvas.height = Math.round(LOUPE_HEIGHT_PX * dpr)
    g.setTransform(1, 0, 0, 1, 0, 0)
    g.clearRect(0, 0, canvas.width, canvas.height)
    const style = getComputedStyle(canvas)
    paintWave(
      g,
      waveColumns(source, fromMs, centreMs + LOUPE_HALF_SPAN_MS, canvas.width),
      canvas.height,
      {
        peak: style.getPropertyValue('--color-fg-faint').trim(),
        body: style.getPropertyValue('--color-accent').trim(),
      },
      LOUPE_WAVE_SPAN,
    )
  }, [source, centreMs, fromMs])
  return (
    <div
      data-testid="cue-grid-loupe"
      aria-hidden="true"
      style={{ width: LOUPE_WIDTH_PX, height: LOUPE_HEIGHT_PX, pointerEvents: 'none' }}
      className="grid-loupe relative overflow-hidden rounded-lg bg-[var(--color-panel)] shadow-[var(--shadow-float)]"
    >
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />
      <span
        data-testid="cue-grid-loupe-line"
        data-tone={tone}
        style={{
          left: `${((lineMs - fromMs) / (LOUPE_HALF_SPAN_MS * 2)) * 100}%`,
          backgroundColor: LINE_COLOUR[tone],
        }}
        className="absolute top-0 bottom-0 w-0.5 -translate-x-1/2"
      />
    </div>
  )
}
