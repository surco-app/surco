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
  blocked,
  labelTellsState = false,
  tip = label,
  ref,
  onClick,
}: {
  testid: string
  label: string
  playing: boolean
  // Play was asked for and nothing sounds yet, as with a file on a slow disk.
  waiting: boolean
  disabled?: boolean
  ringed?: boolean
  // Off for a moment and keeping the focus, which a native disabled would drop.
  blocked?: boolean
  // The label already says play or pause, so a pressed state would say it twice.
  labelTellsState?: boolean
  // What the tooltip says when it is more than the button's name.
  tip?: string
  ref?: React.Ref<HTMLButtonElement>
  onClick: () => void
}): React.JSX.Element {
  return (
    <button
      ref={ref}
      type="button"
      data-testid={testid}
      aria-label={label}
      aria-pressed={labelTellsState ? undefined : playing}
      aria-disabled={blocked || undefined}
      disabled={disabled}
      onClick={blocked ? undefined : onClick}
      className={`press relative flex shrink-0 items-center justify-center text-[var(--color-accent)] hover:bg-[var(--color-hover)] disabled:opacity-40 disabled:hover:bg-transparent aria-disabled:opacity-40 aria-disabled:hover:bg-transparent ${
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
      <Tooltip label={tip} />
    </button>
  )
}
