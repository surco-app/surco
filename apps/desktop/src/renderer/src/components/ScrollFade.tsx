import type React from 'react'

// Goes right after a scroller, over its last lines: more waits below. A sibling and not a mask,
// which would also fade the focus ring of a control at the bottom edge. It takes no room of its
// own, so the box measures the same with it and without it.
export function ScrollFade({ testid, show }: { testid: string; show: boolean }): React.JSX.Element {
  return (
    <div
      aria-hidden="true"
      data-testid={testid}
      hidden={!show}
      className="pointer-events-none relative -mt-10 h-10 shrink-0 bg-gradient-to-b from-transparent to-[var(--color-panel)]"
    />
  )
}
