import type React from 'react'
import { type RefObject, useLayoutEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { RecorderLevels, RecorderState } from '../../../shared/recorder'
import { useLevels } from '../hooks/useRecorder'
import { formatTime } from '../lib/duration'

// Full while it records and hollow while it does not go on, always beside its time. `named`
// says it for who cannot see it, where nothing else does.
export function RecorderDot({
  phase,
  size,
  named = false,
}: {
  phase: RecorderState['phase']
  size: string
  named?: boolean
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const shape = `${size} shrink-0 rounded-full`
  if (phase !== 'recording' && phase !== 'paused' && phase !== 'waiting')
    return <span aria-hidden="true" className={`${shape} bg-[var(--color-line-strong)]`} />
  const full = phase === 'recording'
  return (
    <span
      data-testid="recorder-dot"
      data-dot={full ? 'full' : 'hollow'}
      {...(named
        ? { role: 'img', 'aria-label': tr(`recorder.${phase}`) }
        : { 'aria-hidden': true })}
      className={`${shape} ${full ? 'bg-danger' : 'border-2 border-danger'}`}
    />
  )
}

// Written by hand, as the levels bring it.
export function RecorderTime({
  state: { phase, seconds },
  levels,
  testid,
  className,
}: {
  state: RecorderState
  levels: RefObject<RecorderLevels | null>
  testid: string
  className: string
}): React.JSX.Element {
  const words = useRef<HTMLSpanElement>(null)
  const write = (now: number): void => {
    if (words.current) words.current.textContent = formatTime(now)
  }
  useLevels(levels, (now) => {
    if (phase === 'recording') write(now.seconds)
  })
  // biome-ignore lint/correctness/useExhaustiveDependencies: a phase can begin at the second the last one did, with another written meanwhile
  useLayoutEffect(() => {
    // The state can be older than the last levels, and the time would go back.
    write((phase === 'recording' && levels.current?.seconds) || seconds)
  }, [phase, seconds])
  return <span ref={words} data-testid={testid} className={`${className} tabular-nums`} />
}
