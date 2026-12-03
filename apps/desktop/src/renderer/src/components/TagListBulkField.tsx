import { ChevronRight } from 'lucide-react'
import type React from 'react'
import { useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TrackMetadata } from '../../../shared/types'
import {
  addTagListAll,
  type TagList,
  type TagListStates,
  tagListStates,
  tagListTags,
  tagsOf,
  toggleTagListAll,
} from '../lib/bulkEdit'
import { csvHas, toggleCsv } from '../lib/csv'
import type { TrackItem } from '../types'
import { focusFieldBeside } from './Field'
import { SuggestionChips } from './SuggestionChips'

interface TagListBulkFieldProps {
  label: string
  list: TagList
  presets: string[]
  tracks: TrackItem[]
  invalid?: boolean
  onChangeTracks: (patches: { id: string; meta: Partial<TrackMetadata> }[]) => void
}

interface TagOrder {
  selection: string
  summary: string[]
  rows: Record<string, string[]>
}

function tagOrder(
  selection: string,
  tags: string[],
  tracks: TrackItem[],
  list: TagList,
  stateOf: TagListStates,
): TagOrder {
  const rank = { all: 0, some: 1, none: 2 }
  return {
    selection,
    summary: [...tags].sort(
      (a, b) => rank[stateOf(a)] - rank[stateOf(b)] || stateOf.count(b) - stateOf.count(a),
    ),
    rows: Object.fromEntries(
      tracks.map((t) => {
        const carried = tagsOf(t, list)
        return [
          t.id,
          [...tags].sort(
            (a, b) => Number(carried.has(b.toLowerCase())) - Number(carried.has(a.toLowerCase())),
          ),
        ]
      }),
    ),
  }
}

function sortedAs(tags: string[], order: string[] | undefined): string[] {
  if (!order) return tags
  const at = (tag: string) => {
    const i = order.indexOf(tag)
    return i === -1 ? order.length : i
  }
  return [...tags].sort((a, b) => at(a) - at(b))
}

export function TagListBulkField({
  label,
  list,
  presets,
  tracks,
  invalid,
  onChangeTracks,
}: TagListBulkFieldProps): React.JSX.Element {
  const { t: tr } = useTranslation()
  const [open, setOpen] = useState(false)
  const tags = tagListTags(presets, tracks, list)
  const selection = tracks.map((t) => t.id).join('\n')
  const stateOf = useMemo(() => tagListStates(tracks, list), [tracks, list])
  const [order, setOrder] = useState(() => tagOrder(selection, tags, tracks, list, stateOf))
  if (order.selection !== selection) setOrder(tagOrder(selection, tags, tracks, list, stateOf))
  const summaryTags = sortedAs(tags, order.summary)
  // Every row repeats the same chips, so each row is a group named by what it edits: the
  // summary by the field's label, a track's row by its number and title. min-w-0 undoes a
  // fieldset's min-content floor, which would stop the chip row and titles from shrinking.
  // Beside the chips there is no text box, so the label sits on the first chip's baseline
  // instead of a box-high row, and "Per track" follows as close as it does when stacked.
  const baseId = useId()
  const [draft, setDraft] = useState('')
  // Enter adds and then moves the focus, and leaving the box adds too: the ref empties at
  // once so that blur, which runs before React re-renders, finds nothing left to add.
  const pending = useRef('')
  function type(value: string): void {
    pending.current = value
    setDraft(value)
  }
  function addDraft(): void {
    const typed = pending.current
    if (!typed.trim()) return
    type('')
    onChangeTracks(addTagListAll(tracks, list, typed))
  }
  return (
    <div className="block beside:contents" data-testid={`${list.key}-bulk`}>
      <span
        id={`${baseId}-label`}
        className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-fg-dim compact:mb-0.5 beside:col-start-1 beside:mb-0 beside:max-w-32 beside:flex-row-reverse beside:justify-start beside:self-baseline beside:text-right"
      >
        {label}
        {invalid && (
          <span
            data-testid={`field-required-${list.key}`}
            aria-hidden="true"
            className="h-1.5 w-1.5 rounded-full bg-warn"
          />
        )}
      </span>
      <fieldset
        aria-labelledby={`${baseId}-label`}
        aria-describedby={invalid ? `${baseId}-required` : undefined}
        className="min-w-0 beside:col-start-2 beside:-mt-1.5 beside:self-baseline"
      >
        <input
          data-testid={`field-${list.key}`}
          aria-labelledby={`${baseId}-label`}
          dir="auto"
          value={draft}
          onChange={(e) => type(e.target.value)}
          onBlur={addDraft}
          onKeyDown={(e) => {
            if (
              e.key !== 'Enter' ||
              e.metaKey ||
              e.ctrlKey ||
              e.altKey ||
              e.shiftKey ||
              e.nativeEvent.isComposing
            )
              return
            e.preventDefault()
            addDraft()
            focusFieldBeside(e.currentTarget, 1)
          }}
          className="mb-1.5 w-full truncate rounded-lg border border-[var(--color-line-strong)] bg-[var(--color-field-rest)] px-2.5 py-1.5 text-sm outline-none transition-colors hover:border-[var(--color-line-strong)] hover:bg-[var(--color-hover)]/50 focus:border-[var(--color-accent)] focus:bg-[var(--color-field)] compact:py-1"
        />
        <SuggestionChips
          suggestions={summaryTags}
          foldKey={list.key}
          isOn={(tag) => stateOf(tag) === 'all'}
          isPartial={(tag) => stateOf(tag) === 'some'}
          partialOf={{ count: stateOf.count, total: tracks.length }}
          onPick={(tag) => onChangeTracks(toggleTagListAll(tracks, list, tag))}
        />
      </fieldset>
      {invalid && (
        <span id={`${baseId}-required`} className="sr-only">
          {tr('editor.requiredEmpty')}
        </span>
      )}
      <div className="mt-0.5 ml-[5px] border-l-2 beside:col-start-2 beside:-mt-1.5 compact:beside:-mt-0.5 border-[var(--color-line-strong)] pl-2.5">
        <button
          type="button"
          data-testid={`${list.key}-per-track-toggle`}
          aria-expanded={open}
          aria-controls={`${baseId}-rows`}
          onClick={() => setOpen((v) => !v)}
          className="flex w-full items-center gap-1.5 py-0.5 text-label text-fg-muted transition-colors hover:text-fg"
        >
          <ChevronRight
            className={`h-3 w-3 shrink-0 text-fg-faint transition-transform ${open ? 'rotate-90' : ''}`}
            aria-hidden="true"
          />
          <span>{tr('editor.groupingPerTrack')}</span>
        </button>
        {open && (
          <div id={`${baseId}-rows`} className="mt-1.5 flex flex-col gap-[7px]">
            {tracks.map((t) => (
              <fieldset key={t.id} aria-labelledby={`${baseId}-${t.id}`} className="min-w-0">
                <div
                  id={`${baseId}-${t.id}`}
                  data-testid={`${list.key}-track-${t.id}`}
                  className="flex min-w-0 items-center gap-1.5 text-label text-fg-faint"
                >
                  {t.meta.trackNumber && (
                    <span className="shrink-0 rounded bg-[var(--color-panel-2)] px-1 py-px text-label font-semibold text-fg-dim">
                      {t.meta.trackNumber}
                    </span>
                  )}
                  <span className="truncate">{t.meta.title || t.listLabel}</span>
                </div>
                <SuggestionChips
                  scope={t.id}
                  dim
                  suggestions={sortedAs(tags, order.rows[t.id])}
                  isOn={(tag) => csvHas(t.meta[list.key] ?? '', tag, list.whole, list.separator)}
                  onPick={(tag) =>
                    onChangeTracks([
                      {
                        id: t.id,
                        meta: {
                          [list.key]: toggleCsv(
                            t.meta[list.key] ?? '',
                            tag,
                            list.whole,
                            list.separator,
                          ),
                        },
                      },
                    ])
                  }
                />
              </fieldset>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
