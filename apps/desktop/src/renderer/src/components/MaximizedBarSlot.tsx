import type React from 'react'
import { createContext, useContext } from 'react'
import type { CueProgram } from '../../../shared/djProgram'
import { useActionLine } from '../lib/actionLine'
import { ActionLine } from './ActionLine'

interface BarPlace {
  // The menus hang over it, at the foot of a window.
  up?: boolean
  // Who answers the keyboard there, and gets it back once the line or the queue is used.
  home?: React.RefObject<HTMLElement | null>
}

export interface MaximizedBar {
  // With a program, only what waits for it.
  queuePill: (program?: CueProgram, place?: BarPlace) => React.ReactNode
}

export const MaximizedBarContext = createContext<MaximizedBar>({ queuePill: () => null })

// Where a section with no heading of its own draws the slot: the top of the window, beside the
// traffic lights, in the room the section already leaves there.
export const MaximizedTopContext = createContext<HTMLElement | null>(null)

// A section at full window covers the toolbar, so its heading carries what the toolbar says:
// the line of the last thing done and, in the cue editor, the queue of its program.
// Its width is the same with and without them, so nothing beside it moves when they come: it
// holds its least room always, and a long track title gives way before that.
// `up` is for the foot of a review run, whose heading keeps its room for the reason: there it
// takes what its cell has, from the left, and its menus open upwards.
export function MaximizedBarSlot({
  program,
  up = false,
  home,
}: BarPlace & { program?: CueProgram }): React.JSX.Element {
  const store = useActionLine()
  const { queuePill } = useContext(MaximizedBarContext)
  return (
    <div
      data-testid="maximized-bar"
      className={`flex flex-1 items-center gap-2 ${up ? 'min-w-0' : 'min-w-72 justify-end'}`}
    >
      <div className={`flex min-w-0 flex-1 contain-inline-size ${up ? '' : 'justify-end'}`}>
        {/* The toolbar it covers goes on moving the window under it, and would take its clicks. */}
        <div className="flex min-w-0" style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
          <ActionLine store={store} up={up} home={home} />
        </div>
      </div>
      {program && queuePill(program, { up, home })}
    </div>
  )
}
