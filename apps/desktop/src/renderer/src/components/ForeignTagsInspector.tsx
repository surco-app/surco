import { Undo2, X } from 'lucide-react'
import type React from 'react'
import { useTranslation } from 'react-i18next'
import type { ForeignTag } from '../../../shared/types'
import { Fact, FactList } from './FactList'
import { SectionBody } from './SectionBody'
import { SectionHeader } from './SectionHeader'
import { SECTION_ROOT } from './SectionStrip'
import { SectionVerdict } from './SectionVerdict'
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
  const removing = foreignTags.filter((tag) => foreignRemoved.includes(tag.name)).length
  const found = tr('editor.otherTagsSummary', { count: foreignTags.length })
  const plan = removing > 0 ? tr('editor.otherTagsRemoved', { count: removing }) : undefined

  return (
    <div data-testid="foreign-tags-toggle" className={SECTION_ROOT}>
      <SectionHeader
        sectionId="otherTags"
        title={tr('editor.otherTagsTitle')}
        open={open}
        onToggle={onToggle}
        state={
          open ? null : (
            <SectionVerdict
              found={found}
              foundTestid="foreign-tags-summary"
              plan={plan}
              planTestid="foreign-tags-removed"
            />
          )
        }
        stateLabel={[found, plan].filter(Boolean).join(' · ')}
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
                    // struck-through one. Always there, since hidden it left the values short of
                    // the edge for no reason the eye could find.
                    <button
                      type="button"
                      data-testid="foreign-tag-remove"
                      aria-label={tr(
                        removed ? 'editor.otherTagsRestore' : 'editor.otherTagsRemove',
                        { name: tag.name },
                      )}
                      onClick={() => onToggleRemove(tag.name)}
                      className="press -mr-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-fg-faint hover:bg-[var(--color-hover)] hover:text-fg"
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
