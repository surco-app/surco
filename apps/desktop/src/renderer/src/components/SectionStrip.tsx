import type React from 'react'
import { createContext, useContext, useLayoutEffect, useRef } from 'react'
import { watchStrip } from '../lib/sectionStrip'

// Whether a section title drawn here gets its strip: 'around' in the editor's column, 'inside'
// within a strip already drawn, 'off' anywhere else. Revisar metadatos, the damaged files pane
// and the maximized section draw the same header plain.
export const SectionStripContext = createContext<'off' | 'around' | 'inside'>('off')

// The air under an open section, before the next strip.
export const SECTION_FOOT = 'pb-6 compact:pb-3'

// The root of every section: the hairline of panel between two folded strips. No overflow and
// no margin of its own, or the strip would stop sticking to the editor's top.
export const SECTION_ROOT = 'pb-px'

// The editor's scroller, 32 px clear at each side like the footer under it. The scroll bar's
// gutter takes 9 of the right ones.
export const EDITOR_SCROLL = 'min-h-0 flex-1 overflow-y-auto pr-[23px] pb-8 pl-8'

// The title strip, edge to edge of the editor over its side padding, stuck to the top
// while its section is read. Its layer sits over anything a section places over its content (up
// to z-20: cue marks, trim buttons) and under the menus of the editor and the title bar (z-30).
// A menu opened from the strip is trapped in the strip's layer, so the strip rises with it, or
// the next section's strip would cover it.
export function SectionStrip({ children }: { children: React.ReactNode }): React.ReactNode {
  const place = useContext(SectionStripContext)
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => (ref.current ? watchStrip(ref.current) : undefined), [])
  if (place !== 'around') return children
  return (
    <SectionStripContext value="inside">
      <div
        ref={ref}
        data-testid="section-strip"
        className="sticky top-0 z-[25] -ml-8 -mr-[23px] bg-[var(--color-strip)] pr-[23px] pl-8 py-2 compact:py-1 has-[[aria-haspopup][aria-expanded=true]]:z-30"
      >
        {children}
      </div>
    </SectionStripContext>
  )
}

// The title of a section with nothing to fold (the overwrite notice, the bulk actions). What
// shapes the whole section, such as the cue flow over several tracks, closes its line.
export function SectionTitle({
  children,
  trailing,
}: {
  children: string
  trailing?: React.ReactNode
}): React.JSX.Element {
  return (
    <SectionStrip>
      <div data-testid="section-title" className="flex min-h-6 items-center justify-between gap-3">
        <p className="shrink-0 text-section font-semibold text-fg">{children}</p>
        {trailing}
      </div>
    </SectionStrip>
  )
}
