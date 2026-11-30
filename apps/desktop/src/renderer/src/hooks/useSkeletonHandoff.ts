import type React from 'react'
import { useState } from 'react'

// Content that takes a skeleton's place fades in (data-arriving, see index.css). Only after a
// real wait: content that was already read when it mounted, a track switched to from the cache
// or a list coming back from another view, appears at once. The mark goes when the fade ends,
// so a later remount does not replay it; an animation ending inside the content does not count.
export function useSkeletonHandoff(loading: boolean): {
  'data-arriving': true | undefined
  onAnimationEnd: (e: React.AnimationEvent) => void
} {
  const [wasLoading, setWasLoading] = useState(loading)
  const [arriving, setArriving] = useState(false)
  if (loading !== wasLoading) {
    setWasLoading(loading)
    setArriving(!loading)
  }
  return {
    'data-arriving': arriving || undefined,
    onAnimationEnd: (e) => {
      if (e.target === e.currentTarget) setArriving(false)
    },
  }
}
