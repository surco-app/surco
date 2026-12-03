import type React from 'react'
import { Fragment, useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { Release } from '../../../shared/types'
import { commonValue } from '../lib/bulkEdit'
import { buildFieldSpecs, type FieldSpec } from '../lib/fieldSpecs'
import type { TrackItem } from '../types'
import { CoverPicker } from './CoverPicker'
import { Field } from './Field'
import { PlaylistsBulkField, PlaylistsField } from './PlaylistsField'
import { StarRating } from './StarRating'
import { TagListBulkField } from './TagListBulkField'

// Re-exported from lib so the form and its callers keep a single import site for the
// spec shape while the builder (buildFieldSpecs) stays a pure, testable lib function.
export type { FieldSpec }
export { buildFieldSpecs }

// One field: the compilation checkbox writes the exact '1' the TCMP/COMPILATION tag needs
// (a yes/no fact, not free text; in a mixed selection the box shows indeterminate and
// ticking stamps '1' on every track); every other field is a text Field. Pulled out so both the
// group render and any future caller draw a field the same way.
function renderField(
  f: FieldSpec,
  row: { inline?: boolean; trailing?: React.ReactNode } = {},
): React.JSX.Element {
  if (f.playlists) {
    return f.playlists.multi ? (
      <PlaylistsBulkField
        library={f.playlists.library}
        disabled={f.playlists.disabled}
        label={f.label}
        tree={f.playlists.tree}
        options={f.playlists.options}
        states={f.playlists.bulk.states}
        count={f.playlists.bulk.count}
        locked={f.playlists.locked}
        onToggle={f.playlists.bulk.onToggle}
      />
    ) : (
      <PlaylistsField
        library={f.playlists.library}
        disabled={f.playlists.disabled}
        label={f.label}
        tree={f.playlists.tree}
        options={f.playlists.options}
        value={f.playlists.single.value}
        locked={f.playlists.locked}
        onChange={f.playlists.single.onChange}
      />
    )
  }
  if (f.perTrack) {
    return (
      <TagListBulkField
        label={f.label}
        list={f.perTrack.list}
        presets={f.suggestions ?? []}
        tracks={f.perTrack.tracks}
        invalid={f.invalid}
        onChangeTracks={f.perTrack.onChangeTracks}
      />
    )
  }
  if (f.key === 'compilation') {
    return (
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          data-testid="field-compilation"
          // indeterminate exists only as a DOM property, so it is set through the ref.
          ref={(el) => {
            if (el) el.indeterminate = !!f.mixed
          }}
          checked={f.value === '1'}
          onChange={(e) => f.onChange(e.target.checked ? '1' : '')}
          className="h-4 w-4 shrink-0 accent-[var(--color-accent)]"
        />
        <span className="text-xs font-medium text-fg-dim">{f.label}</span>
      </label>
    )
  }
  return (
    <Field
      name={f.key}
      label={f.label}
      value={f.value}
      placeholder={f.placeholder}
      placeholderTooltip={f.placeholderTooltip}
      placeholderHint={f.placeholderHint}
      onChange={f.onChange}
      onRevert={f.onRevert}
      width={f.width}
      multiline={f.multiline}
      inline={row.inline}
      trailing={row.trailing}
      insertSources={f.insertSources}
      cleanResult={f.cleanResult}
      formatResult={f.formatResult}
      formatAction={f.formatAction}
      restore={f.restore}
      readOnly={f.readOnly}
      readOnlyNote={f.readOnlyNote}
      required={f.required}
      invalid={f.invalid}
      mixed={f.mixed}
      mixedValues={f.mixedValues}
      suggestions={f.suggestions}
      tagList={f.tagList}
      suggesting={f.suggesting}
      audioDerived={f.audioDerived}
    />
  )
}

// A field shares a row only with the one that completes it, and only when the user's order
// already puts them side by side; any other field stands alone. The order itself is never
// rearranged to pack them together.
const ROW_PARTNER: Record<string, string> = {
  trackNumber: 'trackTotal',
  discNumber: 'discTotal',
  bpm: 'key',
}

function toRows(fields: FieldSpec[]): FieldSpec[][] {
  const rows: FieldSpec[][] = []
  for (const f of fields) {
    const last = rows.at(-1)
    if (last?.length === 1 && ROW_PARTNER[last[0].key] === f.key) last.push(f)
    else rows.push([f])
  }
  return rows
}

interface MetadataFormProps {
  item: TrackItem
  isMulti: boolean
  selectedTracks: TrackItem[] | undefined
  release: Release | null
  coverDims: { w: number; h: number } | null
  setCoverDims: (dims: { w: number; h: number } | null) => void
  onChange: (patch: Partial<TrackItem>, opts?: { group?: string }) => void
  onApplyCoverAll?: (coverUrl: string, coverPath?: string, opts?: { group?: string }) => void
  onRemoveCoverAll?: () => void
  onRate: (value: string, run?: number) => void
  fields: FieldSpec[]
}

// The metadata form body: the cover well with the rating under it (one stamp for the whole
// selection in multi) and the fields — a flat list in the user's own order, rendered inline
// in the editor's single scroll (no inner scroller) so browsing never fights a second
// scroll region, fed pre-resolved field specs.
export function MetadataForm({
  item,
  isMulti,
  selectedTracks,
  release,
  coverDims,
  setCoverDims,
  onChange,
  onApplyCoverAll,
  onRemoveCoverAll,
  onRate,
  fields,
}: MetadataFormProps): React.JSX.Element {
  const { t: tr } = useTranslation()
  const ratingLabelId = useId()
  const sharedRating = isMulti && selectedTracks ? commonValue(selectedTracks, 'rating') : undefined
  return (
    <div className="mt-4 @container">
      <div className="flex flex-col gap-5 @[26rem]:flex-row @[26rem]:gap-7 compact:@[26rem]:gap-5">
        {/* The artwork column: the cover and, under it, the rating, both facts about the
            record rather than fields to type, so the fields column opens on the first one. */}
        <div className="flex shrink-0 flex-col items-start gap-3 @[26rem]:items-center">
          <CoverPicker
            item={item}
            isMulti={isMulti}
            selectedTracks={selectedTracks}
            release={release}
            coverDims={coverDims}
            setCoverDims={setCoverDims}
            onChange={onChange}
            onApplyCoverAll={onApplyCoverAll}
            onRemoveCoverAll={onRemoveCoverAll}
          />
          <div className="flex items-center">
            <span id={ratingLabelId} className="sr-only">
              {tr('fields.rating')}
            </span>
            <StarRating
              value={
                isMulti && selectedTracks
                  ? (sharedRating ??
                    String(
                      selectedTracks.reduce(
                        (max, t) => Math.max(max, Number(t.meta.rating) || 0),
                        0,
                      ),
                    ))
                  : (item.meta.rating ?? '')
              }
              mixed={isMulti && !!selectedTracks && sharedRating === undefined}
              onChange={onRate}
              labelledBy={ratingLabelId}
            />
          </div>
        </div>

        {/* One column in the user's order, labels to the left of their inputs the way a
            macOS inspector lays out a form, so a value gets the column's full width instead of
            half of it ("Head Horny's & Migu"). The label track is as wide as the longest
            label, capped so a long custom name wraps instead of starving the inputs. Below
            24rem an input beside its label is narrower than the value it holds, so the labels
            go back on top and each input gets the column's full width. The column stops at
            48rem: past that an input only moves its end further from its label. */}
        <div className="@container min-w-0 flex-1">
          <div className="grid max-w-[48rem] grid-cols-1 gap-y-4 beside:grid-cols-[auto_minmax(0,1fr)] beside:gap-x-3 beside:gap-y-2 compact:gap-y-2 compact:beside:gap-y-1">
            {toRows(fields).map(([f, ...rest]) =>
              f.width ? (
                <Fragment key={f.key}>
                  {renderField(f, {
                    trailing: [
                      ...rest.map((r) => (
                        <Fragment key={r.key}>{renderField(r, { inline: true })}</Fragment>
                      )),
                      ...(f.action
                        ? [
                            <button
                              key="action"
                              type="button"
                              data-testid="number-tracks-btn"
                              onClick={f.action.onApply}
                              className="press h-[26px] self-center rounded-md border border-[var(--color-line-strong)] bg-[var(--color-panel-2)] px-2 text-label text-fg-muted transition-colors hover:text-fg"
                            >
                              {f.action.label}
                            </button>,
                          ]
                        : []),
                    ],
                  })}
                </Fragment>
              ) : f.key === 'compilation' ? (
                <div key={f.key} className="flex beside:col-start-2">
                  {renderField(f)}
                </div>
              ) : (
                <Fragment key={f.key}>{renderField(f)}</Fragment>
              ),
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
