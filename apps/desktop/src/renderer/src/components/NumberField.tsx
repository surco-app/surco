import type React from 'react'
import { useEffect, useRef, useState } from 'react'

const TYPING_PAUSE_MS = 400

export function NumberField({
  testid,
  label,
  value,
  onChange,
  inputRef,
  min,
  max,
  disabled,
  inline = false,
  unit,
}: {
  testid: string
  label: string
  value: number
  onChange: (n: number) => void
  inputRef?: React.RefObject<HTMLInputElement | null>
  // The range ffmpeg accepts, when it has one: a value outside it is brought back in on
  // commit, so the field shows the figure the conversion will really use.
  min?: number
  max?: number
  disabled?: boolean
  // Label, input and unit on one line, for a row that has to keep a fixed height.
  inline?: boolean
  unit?: string
}): React.JSX.Element {
  // The field edits a text draft, not the number: every meaningful value here is
  // negative (-14 LUFS, -1 dBTP), so intermediate states ('', '-', '-0.') must
  // survive typing instead of snapping back to the last committed figure. A step of
  // the arrows is always a whole number and lands at once, so the wave preview follows
  // it; typing lands after a short pause, or on Enter or blur: typing -10 passes
  // through -1, and a per-keystroke commit sent that -1 to the plan (and to the saved
  // default) on the way.
  const [draft, setDraft] = useState(String(value))
  useEffect(() => {
    setDraft((d) => (Number.parseFloat(d) === value ? d : String(value)))
  }, [value])
  const pause = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(pause.current), [])
  function commit(): void {
    clearTimeout(pause.current)
    const n = Number.parseFloat(draft)
    if (!Number.isFinite(n)) {
      setDraft(String(value))
      return
    }
    const clamped = Math.min(max ?? n, Math.max(min ?? n, n))
    setDraft(String(clamped))
    if (clamped !== value) onChange(clamped)
  }
  // Mid-typing, only a finished in-range figure lands: an out-of-range -4 on the way to
  // -45 waits for Enter or blur instead of turning into -5 under the user's fingers.
  function edit(e: React.ChangeEvent<HTMLInputElement>): void {
    const text = e.target.value
    setDraft(text)
    clearTimeout(pause.current)
    const n = Number.parseFloat(text)
    if (!Number.isFinite(n) || n < (min ?? n) || n > (max ?? n)) return
    if (!(e.nativeEvent instanceof InputEvent)) {
      if (n !== value) onChange(n)
      return
    }
    pause.current = setTimeout(() => {
      if (n !== value) onChange(n)
    }, TYPING_PAUSE_MS)
  }
  return (
    <label
      className={`flex text-xs text-fg-muted ${inline ? 'items-center gap-1 whitespace-nowrap' : 'flex-col gap-1'}`}
    >
      {label}
      <input
        ref={inputRef}
        type="number"
        data-testid={testid}
        value={draft}
        step={0.1}
        min={min}
        max={max}
        disabled={disabled}
        onChange={edit}
        // Enter commits here and stops: inside the Settings form it would otherwise also
        // submit, before the committed value had reached the draft being saved.
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return
          e.preventDefault()
          commit()
        }}
        onBlur={commit}
        // In a row it sits under the option that sets it, so at rest it is as quiet as a field of
        // the form. The width holds "-14.5" and the arrows of the browser.
        className={`rounded-lg border text-sm tabular-nums outline-none focus:border-[var(--color-accent)] ${
          inline
            ? 'w-16 border-[var(--color-line-strong)] bg-[var(--color-field-rest)] px-1.5 py-1 focus:bg-[var(--color-field)]'
            : 'w-24 border-[var(--color-input-border)] bg-[var(--color-field)] px-2.5 py-1.5'
        }`}
      />
      {unit}
    </label>
  )
}
