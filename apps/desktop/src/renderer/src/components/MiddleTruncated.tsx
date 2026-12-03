import type React from 'react'
import { useMiddleTruncatedPath, useMiddleTruncatedTitle } from '../hooks/useMiddleTruncatedTitle'

// Each fits into its parent's width by cutting the middle, so the part that tells one
// value from another stays at the end. A screen reader still hears the whole text.
function Fitted({
  fit,
  text,
  testid,
}: {
  fit: { ref: React.RefObject<HTMLSpanElement | null>; text: string }
  text: string
  testid: string
}): React.JSX.Element {
  return (
    <span ref={fit.ref}>
      {fit.text === text ? (
        text
      ) : (
        <>
          <span data-testid={testid} data-full-text={text} aria-hidden="true">
            {fit.text}
          </span>
          <span className="sr-only">{text}</span>
        </>
      )}
    </span>
  )
}

// The folder or file a path names stays in sight. The text may be a sentence that holds
// the path.
export function MiddleTruncatedPath({
  path,
  text = path,
}: {
  path: string
  text?: string
}): React.JSX.Element {
  return <Fitted fit={useMiddleTruncatedPath(text, path)} text={text} testid="path-fit" />
}

// The version in parentheses at the end of a title stays in sight. tailAlone lets it
// stand without the start of the title when that start is on screen already.
export function MiddleTruncatedTitle({
  title,
  tailAlone,
}: {
  title: string
  tailAlone?: boolean
}): React.JSX.Element {
  return <Fitted fit={useMiddleTruncatedTitle(title, tailAlone)} text={title} testid="title-fit" />
}
