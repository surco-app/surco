import { Undo2, X } from 'lucide-react'
import type React from 'react'
import { useTranslation } from 'react-i18next'
import type { ForeignTag } from '../../../shared/types'
import { Fact, FactList } from './FactList'
import { SectionBody } from './SectionBody'
import { SectionHeader } from './SectionHeader'
import { SECTION_ROOT } from './SectionStrip'
import { Tooltip } from './Tooltip'

interface ForeignTagsInspectorProps {
  foreignTags: ForeignTag[]
  foreignRemoved: string[]
  // Flips a tag's "marked for deletion" state: the button marks a live tag and un-marks a
  // struck-through one, so a mis-click is reversible in place instead of only via ⌘Z.
  onToggleRemove: (name: string) => void
  open: boolean
  onToggle: () => void
}

// Renders nowhere when there's nothing foreign to show — most files carry no third-party
// tags, so this stays out of the way until it does. Its rows are those of Properties, and it
// is a real editor section: its fold state rides the
// section store (open/onToggle from the caller), so Settings → Editor can hide or reorder it.
export function ForeignTagsInspector({
  foreignTags,
  foreignRemoved,
  onToggleRemove,
  open,
  onToggle,
}: ForeignTagsInspectorProps): React.JSX.Element | null {
  const { t: tr } = useTranslation()
  if (foreignTags.length === 0) return null

  return (
    <div data-testid="foreign-tags-toggle" className={SECTION_ROOT}>
      <SectionHeader
        sectionId="otherTags"
        title={tr('editor.otherTagsTitle')}
        open={open}
        onToggle={onToggle}
        summary={tr('editor.otherTagsSummary', { count: foreignTags.length })}
        summaryTestId="foreign-tags-summary"
      />
      <SectionBody open={open}>
        <div className="@container mt-4">
          <FactList testid="foreign-tags-list">
            {foreignTags.map((tag, i) => {
              const removed = foreignRemoved.includes(tag.name)
              return (
                <Fact
                  key={tag.name}
                  testid="foreign-tag-row"
                  removed={removed}
                  wide={i === foreignTags.length - 1 && foreignTags.length % 2 === 1}
                  label={
                    <span className="truncate">
                      <Tooltip label={tag.name} />
                      {tag.name}
                    </span>
                  }
                  action={
                    // One toggle: an X marks a live tag for deletion, an undo arrow restores a
                    // struck-through one. A live tag's X only shows on hover so the list stays
                    // clean; a marked tag's restore button stays visible always, since that's
                    // the only way to undo the mark in place. focus-visible keeps both reachable
                    // by keyboard.
                    <button
                      type="button"
                      data-testid="foreign-tag-remove"
                      aria-label={tr(
                        removed ? 'editor.otherTagsRestore' : 'editor.otherTagsRemove',
                        { name: tag.name },
                      )}
                      onClick={() => onToggleRemove(tag.name)}
                      className={`press flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-fg-muted transition-opacity hover:bg-[var(--color-hover)] hover:text-fg focus-visible:opacity-100 ${
                        removed ? 'opacity-100' : 'opacity-0 group-hover/fact:opacity-100'
                      }`}
                    >
                      {removed ? (
                        <Undo2 className="h-3 w-3" aria-hidden="true" />
                      ) : (
                        <X className="h-3 w-3" aria-hidden="true" />
                      )}
                    </button>
                  }
                >
                  <Tooltip label={tag.value} />
                  {tag.value}
                </Fact>
              )
            })}
          </FactList>
        </div>
      </SectionBody>
    </div>
  )
}
