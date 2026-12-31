import type React from 'react'

// The box of every tick in the app, so they share one size and one color. The label and its
// gap stay with each caller; mixed is the half-ticked state of a group.
export function Checkbox({
  mixed = false,
  className = '',
  ref,
  ...input
}: Omit<React.ComponentProps<'input'>, 'type'> & { mixed?: boolean }): React.JSX.Element {
  return (
    <input
      {...input}
      type="checkbox"
      ref={(el) => {
        // Only the DOM property exists for it.
        if (el) el.indeterminate = mixed
        if (typeof ref === 'function') ref(el)
        else if (ref) ref.current = el
      }}
      className={`h-4 w-4 shrink-0 accent-[var(--color-accent)] ${className}`.trimEnd()}
    />
  )
}
