import { Search, X } from 'lucide-react'
import type React from 'react'
import { useRef } from 'react'

interface Props {
  value: string
  onChange: (value: string) => void
  onClear: () => void
  placeholder: string
  ariaLabel: string
  clearLabel: string
  testid: string
  inputRef?: React.RefObject<HTMLInputElement | null>
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void
  // Lets the caller stretch the field in a flex row (the Discogs column wants flex-1).
  className?: string
}

// The shared search field used by both the track-list filter and the Discogs box, so the
// two columns read as one toolbar: a leading magnifier, a clear-X that appears once there
// is text, and the same field chrome.
export function SearchInput({
  value,
  onChange,
  onClear,
  placeholder,
  ariaLabel,
  clearLabel,
  testid,
  inputRef,
  onKeyDown,
  className = '',
}: Props): React.JSX.Element {
  const ownRef = useRef<HTMLInputElement>(null)
  const fieldRef = inputRef ?? ownRef
  return (
    <div className={`relative ${className}`}>
      <Search
        data-testid={`${testid}-icon`}
        className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-faint"
        aria-hidden="true"
      />
      <input
        ref={fieldRef}
        data-testid={testid}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
        aria-label={ariaLabel}
        spellCheck={false}
        placeholder={placeholder}
        // A soft fill and no border, like a macOS search field: the header is chrome around the
        // list, and a bordered box read as one more form control to fill in.
        className="h-8 w-full rounded-lg bg-[var(--color-panel-2)]/60 pl-7 pr-7 text-xs outline-none placeholder:text-fg-faint"
      />
      {value && (
        <button
          type="button"
          data-testid={`${testid}-clear`}
          aria-label={clearLabel}
          // The X unmounts once the field is empty, and the focus it held would fall to the
          // body; the field is where the next search is typed.
          onClick={() => {
            onClear()
            fieldRef.current?.focus()
          }}
          className="press absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-fg-faint after:absolute after:-inset-[3px] after:content-[''] hover:text-fg"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      )}
    </div>
  )
}
