import { Loader2, Pause, Play } from 'lucide-react'
import type React from 'react'
import { Tooltip } from './Tooltip'

// Plays a stretch of a file and stops it: bare in a row of a list, ringed beside a wave. The
// spinner takes the icon's place and size while nothing sounds yet.
export function AuditionButton({
  testid,
  label,
  playing,
  waiting,
  disabled,
  ringed = false,
  onClick,
}: {
  testid: string
  label: string
  playing: boolean
  // Play was asked for and nothing sounds yet, as with a file on a slow disk.
  waiting: boolean
  disabled: boolean
  ringed?: boolean
  onClick: () => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      data-testid={testid}
      aria-label={label}
      aria-pressed={playing}
      disabled={disabled}
      onClick={onClick}
      className={`press relative flex shrink-0 items-center justify-center text-[var(--color-accent)] hover:bg-[var(--color-hover)] disabled:opacity-40 disabled:hover:bg-transparent ${
        ringed
          ? 'h-9 w-9 rounded-full border-[1.5px] border-[var(--color-accent)]'
          : 'h-7 w-7 rounded-md'
      }`}
    >
      {playing && waiting ? (
        <Loader2
          data-testid="audition-waiting"
          className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none"
          aria-hidden="true"
        />
      ) : playing ? (
        <Pause className="h-3.5 w-3.5" fill="currentColor" strokeWidth={0} aria-hidden="true" />
      ) : (
        <Play
          className="h-3.5 w-3.5 translate-x-px"
          fill="currentColor"
          strokeWidth={0}
          aria-hidden="true"
        />
      )}
      <Tooltip label={label} />
    </button>
  )
}
