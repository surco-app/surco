import type React from 'react'

export function UnanalyzedRing({
  className = 'h-3.5 w-3.5',
  testId,
  children,
  'aria-hidden': ariaHidden,
}: {
  className?: string
  testId?: string
  children?: React.ReactNode
  'aria-hidden'?: boolean | 'true' | 'false'
}): React.JSX.Element {
  return (
    <span
      data-testid={testId}
      aria-hidden={ariaHidden}
      className={`group/dot relative ${className} shrink-0 rounded-full border-[1.5px] border-dashed border-[var(--color-fg-faint)]`}
    >
      <span className="absolute inset-[3px] rounded-full bg-[var(--color-fg-faint)] opacity-50" />
      {children}
    </span>
  )
}
