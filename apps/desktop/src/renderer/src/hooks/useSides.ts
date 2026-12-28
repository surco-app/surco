import { useCallback, useEffect, useRef, useState } from 'react'
import type { Side } from '../../../shared/sides'
import { restamp, stampAll, syncSongs, withSide } from '../lib/sides'
import type { TrackItem } from '../types'

interface Params {
  tracks: TrackItem[]
  updateTrack: (id: string, patch: Partial<TrackItem>) => void
}

// The recorded sides and the songs cut from each. One whose rows left the list stays here: an undo
// brings them back under the same ids, and the side with them.
export function useSides({ tracks, updateTrack }: Params): {
  sides: Side[]
  add: (side: Side) => void
  change: (recordingId: string, patch: Partial<Side>) => void
  replaceAll: (sides: Side[]) => void
} {
  const [sides, setSides] = useState<Side[]>([])
  // Both ahead of the render: a second change in the same tick is judged against what the first
  // one left, or every song would seem to have a dial of its own.
  const sidesRef = useRef(sides)
  const rows = useRef(tracks)
  rows.current = tracks

  const publish = useCallback((next: Side[]): void => {
    sidesRef.current = next
    setSides(next)
  }, [])
  const stamp = useCallback(
    (patches: ReturnType<typeof stampAll>): void => {
      if (patches.length === 0) return
      const byId = new Map(patches.map(({ id, patch }) => [id, patch]))
      rows.current = rows.current.map((t) => {
        const patch = byId.get(t.id)
        return patch ? { ...t, ...patch } : t
      })
      for (const { id, patch } of patches) updateTrack(id, patch)
    },
    [updateTrack],
  )

  const add = useCallback(
    (side: Side): void => {
      publish(withSide(sidesRef.current, side))
      stamp(stampAll(side, rows.current))
    },
    [publish, stamp],
  )
  const change = useCallback(
    (recordingId: string, patch: Partial<Side>): void => {
      const before = sidesRef.current.find((side) => side.recordingId === recordingId)
      if (!before) return
      const after = { ...before, ...patch }
      publish(withSide(sidesRef.current, after))
      stamp(restamp(before, after, rows.current))
    },
    [publish, stamp],
  )

  useEffect(() => {
    const synced = syncSongs(sides, tracks)
    // A side changed since this render is synced by the render that change brings.
    if (synced !== sides && sidesRef.current === sides) publish(synced)
  }, [sides, tracks, publish])

  // The songs of a reopened session bring their own dials, so nothing is stamped on them.
  return { sides, add, change, replaceAll: publish }
}
