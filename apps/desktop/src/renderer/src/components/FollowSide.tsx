import type React from 'react'
import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { SECONDARY_BUTTON_SMALL } from '../lib/buttons'

// A setting of a song cut from a vinyl side: whether it is the song's own, and the way back to
// the one of its side.
export interface SideFollow {
  own: boolean
  onFollow: () => void
}

export function FollowSide({
  own,
  onFollow,
  testid,
}: SideFollow & { testid: string }): React.JSX.Element {
  const { t: tr } = useTranslation()
  const rowRef = useRef<HTMLDivElement>(null)
  return (
    // The row holds the focus as its button hides, or the keys of the editor would lose their place.
    <div ref={rowRef} tabIndex={-1} className="mt-2 outline-none">
      {/* Its room is there from the start, so making a setting the song's own moves nothing. */}
      <button
        type="button"
        data-testid={testid}
        data-own={own}
        onClick={() => {
          rowRef.current?.focus()
          onFollow()
        }}
        className={`-ml-3 ${SECONDARY_BUTTON_SMALL} ${own ? '' : 'invisible'}`}
      >
        {tr('side.follow')}
      </button>
    </div>
  )
}
