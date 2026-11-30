import type React from 'react'
import { useState } from 'react'

// Content that takes a skeleton's place fades in (data-arriving, see index.css). Only after a
// real wait, and only if the content is on screen the moment the wait ends: content that was
// already read when it mounted, or that finished reading while hidden (a folded section, a
// failed read, a view on top), appears at once. The mark goes when the fade ends or the content
// is hidden, so a later remount does not replay it; an animation ending inside does not count.
export function useSkeletonHandoff(
  loading: boolean,
  shown: boolean,
): {
  'data-arriving': true | undefined
  onAnimationEnd: (e: React.AnimationEvent) => void
} {
  const [wasLoading, setWasLoading] = useState(loading)
  const [arriving, setArriving] = useState(false)
  if (loading !== wasLoading) {
    setWasLoading(loading)
    setArriving(!loading && shown)
  } else if (arriving && !shown) {
    setArriving(false)
  }
  return {
    'data-arriving': arriving || undefined,
    onAnimationEnd: (e) => {
      if (e.target === e.currentTarget) setArriving(false)
    },
  }
}
