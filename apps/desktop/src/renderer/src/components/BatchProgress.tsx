export function BatchProgress({
  done,
  total,
  text,
  track,
  testid,
}: {
  done: number
  total: number
  text: string
  track: string
  testid: string
}) {
  // As tall as the footer it stands in for, so the block does not jump when a run starts or ends.
  return (
    <div data-testid={testid} className="mt-3 min-h-7 text-xs text-fg-dim">
      <div
        role="progressbar"
        aria-label={text}
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={done}
        className="h-0.5 overflow-hidden rounded-full bg-[var(--color-line)]"
      >
        <div
          className="h-full origin-left bg-[var(--color-accent)] transition-transform duration-240 ease-standard motion-reduce:transition-none"
          style={{ transform: `scaleX(${done / total})` }}
        />
      </div>
      <p className="mt-1.5 flex gap-1.5">
        <span className="shrink-0 tabular-nums">{text}</span>
        <span data-testid={`${testid}-track`} className="min-w-0 truncate text-fg">
          {track}
        </span>
      </p>
    </div>
  )
}
