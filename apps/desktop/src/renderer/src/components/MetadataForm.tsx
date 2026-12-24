import type React from 'react'
import { Fragment, useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { Release } from '../../../shared/types'
import { commonValue } from '../lib/bulkEdit'
import { buildFieldSpecs, type FieldSpec } from '../lib/fieldSpecs'
import type { TrackItem } from '../types'
import { CoverPicker } from './CoverPicker'
import { FIELD_LABEL_CLASS, FIELD_ROW_CLASS, Field } from './Field'
import { PlaylistsBulkField, PlaylistsField } from './PlaylistsField'
import { SectionSubhead } from './SectionSubhead'
import { StarRating } from './StarRating'
import { TagListBulkField } from './TagListBulkField'

// Re-exported from lib so the form and its callers keep a single import site for the
// spec shape while the builder (buildFieldSpecs) stays a pure, testable lib function.
export type { FieldSpec }
export { buildFieldSpecs }

// The box writes the exact '1' the TCMP/COMPILATION tag needs (a yes/no fact, not free text; in a
// mixed selection it shows indeterminate and ticking stamps '1' on every track). The row crosses
// the form, so only the box and its name take the click.
function CompilationRow({ f }: { f: FieldSpec }): React.JSX.Element {
  const id = useId()
  return (
    <div className={`flex items-center gap-2 ${FIELD_ROW_CLASS}`}>
      <span className={`${FIELD_LABEL_CLASS} min-h-[34px] compact:min-h-[26px]`}>
        <label htmlFor={id}>{f.label}</label>
      </span>
      <span className="ml-[9px] flex shrink-0 beside:self-center">
        <input
          id={id}
          type="checkbox"
          data-testid="field-compilation"
          // indeterminate exists only as a DOM property, so it is set through the ref.
          ref={(el) => {
            if (el) el.indeterminate = !!f.mixed
          }}
          checked={f.value === '1'}
          onChange={(e) => f.onChange(e.target.checked ? '1' : '')}
          className="h-4 w-4 accent-[var(--color-accent)]"
        />
      </span>
    </div>
  )
}

// One field, whatever draws it. Pulled out so both the group render and any future caller draw a
// field the same way.
function renderField(
  f: FieldSpec,
  row: { inline?: boolean; trailing?: React.ReactNode; heading?: 'title' | 'artist' } = {},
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
    return <CompilationRow f={f} />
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
      heading={row.heading}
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

const HEADING = ['title', 'artist'] as const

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
// selection in multi) and, beside it, the title and the artist, which say what track this is
// wherever Settings places them. Under them the rest of the fields, a flat list in the user's
// own order, and the playlists of each program. Rendered inline in the editor's single scroll
// (no inner scroller) so browsing never fights a second scroll region, fed pre-resolved field
// specs.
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
  const playlistsLabelId = useId()
  const heading = HEADING.flatMap((key) => {
    const spec = fields.find((f) => f.key === key)
    return spec ? [{ key, spec }] : []
  })
  const playlists = fields.filter((f) => f.playlists)
  const rows = toRows(fields.filter((f) => !f.playlists && !heading.some((h) => h.spec === f)))
  const sharedRating = isMulti && selectedTracks ? commonValue(selectedTracks, 'rating') : undefined
  return (
    <div className="mt-4 @container">
      {/* As tall as the cover with its stepper and resolution, which come and go with the
          release found and the artwork read: the fields are under it now and would jump. In
          compact both are drawn over the cover, so the cover alone sets the height. */}
      <div
        data-testid="metadata-card"
        className="flex flex-col @[17rem]:min-h-[173px] @[17rem]:flex-row @[17rem]:gap-2.5 @[26rem]:min-h-[189px] compact:@[17rem]:min-h-[115px]"
      >
        {/* The artwork column: the cover and, under it, the rating, both facts about the
            record rather than fields to type. */}
        <div className="flex shrink-0 flex-col items-start gap-2 @[17rem]:items-center compact:gap-0.5">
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

        {/* Title and artist keep the same height whatever they hold, so changing track moves
            nothing under them. Out by the padding of their boxes when the cover is above. */}
        {heading.length > 0 && (
          <div data-testid="metadata-heading" className="-ml-[9px] min-w-0 flex-1 @[17rem]:ml-0">
            {heading.map(({ key, spec }) => (
              <Fragment key={key}>{renderField(spec, { heading: key })}</Fragment>
            ))}
          </div>
        )}
      </div>

      {/* One column in the user's order, labels to the left of their values the way a macOS
          inspector lays out a form. The label track is as wide as the longest label, capped so a
          long custom name wraps instead of starving the values, and the playlists share it.
          Below 24rem a value beside its label has less room than what it holds, so the labels
          go back on top. The column stops at 48rem: past that a value only moves its end
          further from its label. */}
      <div
        data-testid="metadata-rows"
        className="mt-3 grid max-w-[48rem] grid-cols-1 beside:grid-cols-[auto_minmax(0,1fr)] beside:gap-x-2 compact:mt-0"
      >
        {rows.map(([f, ...rest]) => (
          <Fragment key={f.key}>
            {renderField(
              f,
              f.width
                ? {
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
                              className="press my-1 h-[26px] rounded-md border border-[var(--color-line-strong)] bg-[var(--color-panel-2)] px-2 text-label text-fg-muted transition-colors hover:text-fg compact:my-0.5 compact:h-[22px]"
                            >
                              {f.action.label}
                            </button>,
                          ]
                        : []),
                    ],
                  }
                : {},
            )}
          </Fragment>
        ))}
        {/* Which lists the track is in is no tag of its file, so the programs go together
            under all of them. */}
        {playlists.length > 0 && (
          // biome-ignore lint/a11y/useSemanticElements: a fieldset lays out its legend and content apart from the grid the rows share with the ones above
          <div
            role="group"
            data-testid="metadata-playlists"
            aria-labelledby={playlistsLabelId}
            className="pt-4 beside:col-span-2 beside:grid beside:grid-cols-subgrid compact:pt-1.5"
          >
            <SectionSubhead id={playlistsLabelId} className="beside:col-span-2">
              {tr('editor.playlists.group')}
            </SectionSubhead>
            {playlists.map((f) => (
              <Fragment key={f.key}>{renderField(f)}</Fragment>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
