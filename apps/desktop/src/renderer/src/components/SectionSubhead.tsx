import type React from 'react'

// The one typography for a caption that opens a group WITHIN a section — Properties'
// "Audio"/"File", Loudness' "Loudness", Trim's wave labels, Declick's ladders.
// Sentence case like the captions in macOS panels: tracked capitals read as a web page.
const SECTION_SUBHEAD = 'text-label font-medium text-fg-dim'

// Renders the caption as an h4, one level under the section's own h3 header, so it shows
// in a screen reader's outline; callers pass className for the layout-specific wrapping (a
// flex row with a stepper, a grid col-span) that differs per site.
export function SectionSubhead({
  children,
  className = '',
  id,
}: {
  children: React.ReactNode
  className?: string
  id?: string
}): React.JSX.Element {
  return (
    <h4 id={id} className={`${SECTION_SUBHEAD} ${className}`}>
      {children}
    </h4>
  )
}
