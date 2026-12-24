import type React from 'react'
import { useContext } from 'react'
import { SectionStripContext } from './SectionStrip'

// The label that opens a phase of the editor (Audio / Output; the opening Metadata phase has no heading of its own). The editor is a
// flat list of same-weight sections; without a marker the eye can't tell where
// "describe the file" ends and "operate on the audio" begins.
//
// The label leads, then a hairline runs from its side out to the panel edge — the trailing
// rule is what marks a PHASE as a different KIND of element than a section's own
// subheads (Properties' "Audio"/"File" captions, Loudness' "Loudness"), which carry no such
// line. This replaced a full-width rule that used to cross the whole panel ABOVE the label:
// stacked a few pixels from each section's own hairlines, it read as too many lines. One
// short line beside the word, and generous space below it, does the separating instead.
//
// The phase is the top of the editor's outline, but not its loudest text: at 15px full-strength
// it competed with the section it opens ("File" over "Metadata"). It is a quiet 12px dim label,
// the way a macOS sidebar names its groups, and the trailing hairline plus the space around it
// are what keep it apart from a section's own subheads.
//
// In the editor the title strips already part one section from the next, so the label drops the
// line and steps under the titles in size, weight and tone. What follows about the line is the
// look it keeps in Revisar metadatos.
//
// Rendered by Editor whenever the group changes down the user-ordered list, so a reordered
// list still labels correctly.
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
      {/* The phase label leads, then a hairline runs from its side out to the panel edge.
          It replaces the full-width top rule that used to cross the whole panel: one short
          line beside the word instead of a heavy band above it, so a column of phases reads
          as a sequence of labels, not a stack of dividers. An h2, so the phases head the
          editor's outline for a screen reader, above each section's h3. */}
      <h2 className="shrink-0 text-xs font-semibold text-fg-dim">{label}</h2>
      <span
        data-testid="group-rule"
        aria-hidden="true"
        className="h-px flex-1 bg-[var(--color-line)]"
      />
    </div>
  )
}
