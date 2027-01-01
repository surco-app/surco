import type React from 'react'
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { SECONDARY_BUTTON_SMALL } from '../lib/buttons'

// The session of the last run, offered under the lines of the empty list. That screen is one
// button, which cannot hold another, so this is laid over it from outside, in the room it keeps
// below its words (`--empty-dropzone`): nothing of it moves when the offer comes or goes, and a
// press beside the offer still reaches the button underneath.
export function ReopenSession({
  count,
  onReopen,
}: {
  count: number
  onReopen: () => void
}): React.JSX.Element | null {
  const { t: tr } = useTranslation()
  // It goes while the session is read and comes back if nothing was found. The focus it had then
  // is its own again, unless it was taken somewhere else meanwhile.
  const button = useRef<HTMLButtonElement>(null)
  const pressedWithFocus = useRef(false)
  useEffect(() => {
    if (count === 0) return
    if (pressedWithFocus.current && document.activeElement === document.body)
      button.current?.focus()
    pressedWithFocus.current = false
  }, [count])
  if (count === 0) return null
  return (
    <div
      className="empty-copy-in pointer-events-none absolute inset-x-0 bottom-[anchor(bottom)] mb-3 flex justify-center [position-anchor:--empty-dropzone]"
      style={{ animationDelay: '0.22s' }}
    >
      <button
        ref={button}
        type="button"
        data-testid="reopen-session"
        onClick={() => {
          pressedWithFocus.current = document.activeElement === button.current
          onReopen()
        }}
        className={`pointer-events-auto whitespace-nowrap ${SECONDARY_BUTTON_SMALL}`}
      >
        {tr('lastSession.reopen', { count })}
      </button>
    </div>
  )
}
