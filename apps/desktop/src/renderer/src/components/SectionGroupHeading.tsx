import type React from 'react'
import { useContext } from 'react'
import { SectionStripContext } from './SectionStrip'

// The label that opens a phase of a flat list of sections: where "describe the file" ends and
// "operate on the audio" begins. It has two looks.
//
// In the editor (Audio and Output; the opening Metadata phase has no heading) the title strips
// already part one section from the next, so the label is only a word, with no line, under the
// titles in size, weight and tone.
//
// In Revisar metadatos nothing else parts the phases, so a short hairline runs from the label to
// the panel edge: it tells a phase from a section's own subheads, which carry no line. A rule
// across the whole panel above the label read as one line too many. The label stays quiet, 12 px
// and dim, because louder it competed with the section it opens.
//
// Rendered whenever the group changes down the user-ordered list, so a reordered list still
// labels correctly.
export function SectionGroupHeading({
  label,
  testid,
  first,
}: {
  label: string
  testid: string
  // The very first group needs no separator above it — nothing precedes it.
  first?: boolean
}): React.JSX.Element {
  const inEditor = useContext(SectionStripContext) === 'around'
  if (inEditor)
    return (
      <div data-testid={testid} className="pt-4.5 pb-1.5 compact:pt-2.5 compact:pb-1">
        <h2 className="text-label font-medium text-fg-faint">{label}</h2>
      </div>
    )
  return (
    <div data-testid={testid} className={`flex items-center gap-3 ${first ? 'mb-4' : 'mt-9 mb-5'}`}>
      {/* An h2, so the phases head the outline for a screen reader, above each section's h3. */}
      <h2 className="shrink-0 text-xs font-semibold text-fg-dim">{label}</h2>
      <span
        data-testid="group-rule"
        aria-hidden="true"
        className="h-px flex-1 bg-[var(--color-line)]"
      />
    </div>
  )
}
