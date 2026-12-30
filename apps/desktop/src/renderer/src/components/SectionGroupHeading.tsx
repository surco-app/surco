import type React from 'react'

// The name of the group open in Revisar metadatos, over its sections. Nothing else parts it
// from them, so a short hairline runs from the label to the panel edge: it tells the group from
// a section's own subheads, which carry no line. The label stays quiet, 12 px and dim, because
// louder it competed with the section it opens. The editor has none: its title strips already
// part the sections, and a lone "Audio" between two of them read as a stray word.
export function SectionGroupHeading({
  label,
  testid,
}: {
  label: string
  testid: string
}): React.JSX.Element {
  return (
    <div data-testid={testid} className="mb-4 flex items-center gap-3">
      {/* An h2, so the group heads the outline for a screen reader, above each section's h3. */}
      <h2 className="shrink-0 text-xs font-semibold text-fg-dim">{label}</h2>
      <span
        data-testid="group-rule"
        aria-hidden="true"
        className="h-px flex-1 bg-[var(--color-line)]"
      />
    </div>
  )
}
