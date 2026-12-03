import type React from 'react'
import { useMiddleTruncatedPath } from '../hooks/useMiddleTruncatedTitle'

// Fits into its parent's width by cutting the path in the middle, so the folder or file
// it names stays at the end. The text may be a sentence that holds the path. A screen
// reader still hears the whole text.
export function MiddleTruncatedPath({
  path,
  text = path,
}: {
  path: string
  text?: string
}): React.JSX.Element {
  const fit = useMiddleTruncatedPath(text, path)
  return (
    <span ref={fit.ref}>
      {fit.text === text ? (
        text
      ) : (
        <>
          <span data-testid="path-fit" aria-hidden="true">
            {fit.text}
          </span>
          <span className="sr-only">{text}</span>
        </>
      )}
    </span>
  )
}
