import { GripVertical, X } from 'lucide-react'
import type React from 'react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { LABEL_FONT_SIZE, LABEL_FONT_SPACING, type LabelFont } from '../../../shared/labelFont'
import type { Settings } from '../../../shared/types'
import {
  keyNameOf,
  MAX_VINYL_PARTS,
  VINYL_BLOCKS,
  type VinylBlock,
  type VinylPart,
  type VinylRow,
} from '../../../shared/vinylCount'
import {
  MAX_FORMAT_TEXT,
  plainLabel,
  VINYL_FORMAT_IDS,
  VINYL_FORMATS,
  type VinylFormat,
  type VinylFormatId,
  vinylLabelText,
} from '../../../shared/vinylFormat'
import { useLatest } from '../hooks/useLatest'
import { SECONDARY_BUTTON_SMALL } from '../lib/buttons'
import { computerFonts } from '../lib/vinylLabelPrint'
import { CountStepper } from './CountStepper'
import { SegmentedControl } from './SegmentedControl'
import { Select } from './Select'
import { ICON_BUTTON, ROW_TOOLS, VINYL_FIELD } from './vinylLabelStyles'

const CAPTION = 'mb-1.5 block truncate text-xs text-fg-muted'
// Enough of the count to see how it is written, and no more than the card holds.
const SHOWN = 3

// The record being counted when it says enough, or one made up with the DJ's own parts.
export const sampleRows = (rows: VinylRow[], parts: VinylPart[]): VinylRow[] =>
  rows.length >= SHOWN
    ? rows.slice(0, SHOWN)
    : [192, 64, 128].map((beats, i) => ({ part: parts[i % parts.length].name, beats }))

// Everything a DJ sets once: how the count is written and set, what a stroke is worth and their parts.
export function VinylFormatPane({
  rows,
  parts,
  block,
  format,
  own,
  font,
  onSave,
  onParts,
  onRename,
  onProblem,
}: {
  rows: VinylRow[]
  parts: VinylPart[]
  block: VinylBlock
  format: VinylFormatId
  own: VinylFormat
  font: LabelFont
  onSave: (patch: Partial<Settings>) => void
  onParts: (parts: VinylPart[]) => void
  onRename: (at: number, name: string) => void
  onProblem: (text: string | null) => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const saveOwn = (patch: Partial<VinylFormat>): void =>
    onSave({ vinylOwnFormat: { ...own, ...patch } })

  const sample = sampleRows(rows, parts)

  const lastName = useRef<HTMLInputElement>(null)
  const added = useRef(false)
  // biome-ignore lint/correctness/useExhaustiveDependencies: one part more is what there is to name
  useEffect(() => {
    if (added.current) {
      lastName.current?.focus()
      lastName.current?.select()
    }
    added.current = false
  }, [parts.length])

  const move = (from: number, to: number): void => {
    if (to < 0 || to >= parts.length || to === from) return
    const next = [...parts]
    next.splice(to, 0, ...next.splice(from, 1))
    onParts(next)
  }
  const grips = useRef<(HTMLButtonElement | null)[]>([])
  // Armed from the grip, as in Settings → Fields, so the fields of the row still select text.
  const [dragged, setDragged] = useState<number | null>(null)
  const [over, setOver] = useState<number | null>(null)
  const dropped = (): void => {
    setDragged(null)
    setOver(null)
  }

  const freeKey = [...'123456789'].find((k) => parts.every((p) => p.key !== k)) ?? '0'
  // A part is known by its name, so two alike would count as one.
  const freeName = (): string => {
    let n = 1
    while (parts.some((p) => p.name === tr('vinylLabel.newPart', { n }))) n += 1
    return tr('vinylLabel.newPart', { n })
  }
  const change = (at: number, patch: Partial<VinylPart>): void =>
    onParts(parts.map((old, i) => (i === at ? { ...old, ...patch } : old)))

  return (
    <>
      <p className={CAPTION}>{tr('vinylLabel.format')}</p>
      {/* biome-ignore lint/a11y/useSemanticElements: a set of toggles, not a form fieldset */}
      <div role="group" aria-label={tr('vinylLabel.format')} className="grid grid-cols-4 gap-3">
        {VINYL_FORMAT_IDS.map((id) => (
          <button
            key={id}
            type="button"
            data-testid={`vinyl-format-${id}`}
            aria-pressed={id === format}
            onClick={() => onSave({ vinylFormat: id })}
            className="press flex h-24 flex-col items-start overflow-hidden rounded-lg bg-[var(--color-strip)] px-3 py-2.5 text-left text-sm hover:bg-[var(--color-hover)] aria-pressed:bg-[var(--color-accent-soft)]"
          >
            {id === 'own' && (
              <span className="mb-1 w-full truncate text-xs text-fg-muted">
                {tr('vinylLabel.own')}
              </span>
            )}
            <span className="w-full overflow-hidden whitespace-pre text-ellipsis">
              {plainLabel(
                vinylLabelText(sample, parts, block, id === 'own' ? own : VINYL_FORMATS[id]),
              )}
            </span>
          </button>
        ))}
      </div>
      {format === 'own' && (
        <div data-testid="vinyl-own" className="mt-4 grid grid-cols-3 gap-x-3 gap-y-4">
          <div>
            <p className={CAPTION}>{tr('vinylLabel.goesFirst')}</p>
            <SegmentedControl
              fill
              snug
              options={['number', 'part'] as const}
              value={own.first}
              onChange={(first) => saveOwn({ first })}
              testidPrefix="vinyl-own-first"
              labelFor={(v) => tr(`vinylLabel.${v}`)}
              label={tr('vinylLabel.goesFirst')}
            />
          </div>
          <div>
            <p className={CAPTION}>{tr('vinylLabel.writtenBy')}</p>
            <SegmentedControl
              fill
              snug
              options={['name', 'key'] as const}
              value={own.by}
              onChange={(by) => saveOwn({ by })}
              testidPrefix="vinyl-own-by"
              labelFor={(v) => tr(`vinylLabel.${v}`)}
              label={tr('vinylLabel.writtenBy')}
            />
          </div>
          <label>
            <span className={CAPTION}>{tr('vinylLabel.between')}</span>
            <input
              data-testid="vinyl-own-between"
              maxLength={MAX_FORMAT_TEXT}
              value={own.between}
              onChange={(e) => saveOwn({ between: e.target.value })}
              className={`${VINYL_FIELD} w-full`}
            />
          </label>
          <div>
            <p className={CAPTION}>{tr('vinylLabel.nextPart')}</p>
            <SegmentedControl
              fill
              snug
              options={['newLine', 'inRun'] as const}
              value={own.lines ? 'newLine' : 'inRun'}
              onChange={(v) => saveOwn({ lines: v === 'newLine' })}
              testidPrefix="vinyl-own-next"
              labelFor={(v) => tr(`vinylLabel.${v}`)}
              label={tr('vinylLabel.nextPart')}
            />
          </div>
          <label className={own.lines ? 'opacity-40' : ''}>
            <span className={CAPTION}>{tr('vinylLabel.separator')}</span>
            <input
              data-testid="vinyl-own-separator"
              disabled={own.lines}
              maxLength={MAX_FORMAT_TEXT}
              value={own.separator}
              onChange={(e) => saveOwn({ separator: e.target.value })}
              className={`${VINYL_FIELD} w-full`}
            />
          </label>
        </div>
      )}
      <FontControls font={font} onChange={(labelFont) => onSave({ labelFont })} />
      <div className="mt-6 grid grid-cols-2 gap-x-3">
        <div>
          <p className={CAPTION}>{tr('vinylLabel.parts')}</p>
          {parts.map((p, i) => (
            // biome-ignore lint/a11y/noStaticElementInteractions: dragging is for the pointer, the grip moves the part with the arrows
            <div
              // biome-ignore lint/suspicious/noArrayIndexKey: its key and its name are what is edited here
              key={i}
              data-testid={`vinyl-part-${i}`}
              draggable={dragged === i}
              onDragStart={(e) => {
                e.dataTransfer.effectAllowed = 'move'
                e.dataTransfer.setData('text/plain', p.name)
              }}
              onDragOver={(e) => {
                if (dragged === null) return
                e.preventDefault()
                setOver(i)
              }}
              onDragLeave={() => setOver((at) => (at === i ? null : at))}
              onDrop={(e) => {
                e.preventDefault()
                if (dragged !== null) move(dragged, i)
                dropped()
              }}
              onDragEnd={dropped}
              onMouseUp={dropped}
              className={`group mb-2 flex items-center gap-2 rounded-lg ${dragged === i ? 'opacity-40' : ''} ${over === i && dragged !== i ? '[&_input]:border-[var(--color-accent)]' : ''}`}
            >
              <button
                type="button"
                ref={(el) => {
                  grips.current[i] = el
                }}
                data-testid={`vinyl-part-grip-${i}`}
                aria-label={tr('vinylLabel.movePart', { name: p.name })}
                onMouseDown={() => setDragged(i)}
                onKeyDown={(e) => {
                  const to = e.key === 'ArrowUp' ? i - 1 : e.key === 'ArrowDown' ? i + 1 : i
                  if (to === i) return
                  e.preventDefault()
                  move(i, to)
                  grips.current[to]?.focus()
                }}
                className="press -mr-1 -ml-1 flex h-8 w-5 shrink-0 cursor-grab items-center justify-center rounded-md text-fg-dim hover:text-fg-muted"
              >
                <GripVertical className="h-4 w-4" aria-hidden="true" />
              </button>
              <input
                data-testid={`vinyl-part-key-${i}`}
                readOnly
                value={p.key}
                aria-label={tr('vinylLabel.partKey', { name: p.name })}
                onKeyDown={(e) => {
                  const key = keyNameOf(e.key)
                  if (!key || e.metaKey || e.ctrlKey || e.altKey) return
                  e.preventDefault()
                  const owner = parts.find((other) => other.key === key)
                  onProblem(
                    owner && owner !== p
                      ? tr('vinylLabel.keyTaken', { key, name: owner.name })
                      : null,
                  )
                  if (!owner) change(i, { key })
                }}
                className={`${VINYL_FIELD} w-9 shrink-0 px-0 text-center font-semibold`}
              />
              <span className="relative min-w-0 flex-1">
                <PartName
                  ref={i === parts.length - 1 ? lastName : undefined}
                  testid={`vinyl-part-name-${i}`}
                  name={p.name}
                  others={parts.filter((_, at) => at !== i).map((other) => other.name)}
                  onRename={(name) => onRename(i, name)}
                />
                <span className={`${ROW_TOOLS} absolute inset-y-0 right-0.5`}>
                  <button
                    type="button"
                    data-testid={`vinyl-part-remove-${i}`}
                    disabled={parts.length === 1}
                    onClick={() => onParts(parts.filter((_, at) => at !== i))}
                    aria-label={tr('vinylLabel.removePart', { name: p.name })}
                    className={ICON_BUTTON}
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </span>
              </span>
            </div>
          ))}
          <button
            type="button"
            data-testid="vinyl-part-add"
            disabled={parts.length >= MAX_VINYL_PARTS}
            onClick={() => {
              added.current = true
              onParts([...parts, { key: freeKey, name: freeName() }])
            }}
            className={`${SECONDARY_BUTTON_SMALL} -ml-3`}
          >
            {tr('vinylLabel.addPart')}
          </button>
        </div>
        <div>
          <p className={CAPTION}>{tr('vinylLabel.block')}</p>
          <SegmentedControl
            fill
            options={VINYL_BLOCKS.map(String)}
            value={String(block)}
            onChange={(v) => onSave({ vinylBlock: VINYL_BLOCKS.find((b) => String(b) === v) })}
            testidPrefix="vinyl-block"
            labelFor={(v) => v}
            label={tr('vinylLabel.block')}
          />
        </div>
      </div>
    </>
  )
}

// How the label is set. The preview beside it shows each change as it is made.
function FontControls({
  font,
  onChange,
}: {
  font: LabelFont
  onChange: (font: LabelFont) => void
}): React.JSX.Element {
  const { t: tr, i18n } = useTranslation()
  const [families, setFamilies] = useState<string[]>([])
  useEffect(() => {
    let here = true
    computerFonts().then(
      (found) => here && setFamilies(found),
      (error) => console.error('[vinylLabel] no fonts read', error),
    )
    return () => {
      here = false
    }
  }, [])
  const offered =
    font.family && !families.includes(font.family) ? [font.family, ...families] : families
  const tenths = Math.round(font.spacing * 10)
  return (
    <div data-testid="vinyl-font" className="mt-6 grid grid-cols-4 gap-x-3">
      <div>
        <p className={CAPTION}>{tr('vinylLabel.font')}</p>
        <Select
          fullWidth
          label={tr('vinylLabel.font')}
          testid="vinyl-font-family"
          value={font.family}
          options={[
            { value: '', label: 'HarmonyOS Sans' },
            ...offered.map((name, i) => ({ value: name, label: name, divided: i === 0 })),
          ]}
          onChange={(family) => onChange({ ...font, family })}
        />
      </div>
      <div>
        <p className={CAPTION}>{tr('vinylLabel.weight')}</p>
        <SegmentedControl
          fill
          snug
          options={['normal', 'bold'] as const}
          value={font.bold ? 'bold' : 'normal'}
          onChange={(v) => onChange({ ...font, bold: v === 'bold' })}
          testidPrefix="vinyl-font-weight"
          labelFor={(v) => tr(`vinylLabel.${v}`)}
          label={tr('vinylLabel.weight')}
        />
      </div>
      <div className="text-sm">
        <p className={CAPTION}>{tr('vinylLabel.fontSize')}</p>
        <span className="flex h-8 items-center">
          <CountStepper
            value={font.size}
            {...LABEL_FONT_SIZE}
            onChange={(size) => onChange({ ...font, size })}
            labels={{ fewer: tr('vinylLabel.fontSmaller'), more: tr('vinylLabel.fontBigger') }}
            testids={{
              fewer: 'vinyl-font-smaller',
              value: 'vinyl-font-size',
              more: 'vinyl-font-bigger',
            }}
          />
        </span>
      </div>
      <div className="text-sm">
        <p className={CAPTION}>{tr('vinylLabel.spacing')}</p>
        <span className="flex h-8 items-center">
          <CountStepper
            value={tenths}
            shown={new Intl.NumberFormat(i18n.language, {
              minimumFractionDigits: 1,
              signDisplay: 'negative',
            }).format(tenths / 10)}
            min={LABEL_FONT_SPACING.min * 10}
            max={LABEL_FONT_SPACING.max * 10}
            onChange={(next) => onChange({ ...font, spacing: next / 10 })}
            labels={{ fewer: tr('vinylLabel.linesCloser'), more: tr('vinylLabel.linesApart') }}
            testids={{
              fewer: 'vinyl-spacing-less',
              value: 'vinyl-spacing',
              more: 'vinyl-spacing-more',
            }}
          />
        </span>
      </div>
    </div>
  )
}

// The name is the part's own once it is written whole, and also when Escape closes the window on
// it. Blank, or that of another part, it stays as it was.
function PartName({
  ref,
  testid,
  name,
  others,
  onRename,
}: {
  ref?: React.Ref<HTMLInputElement>
  testid: string
  name: string
  others: string[]
  onRename: (name: string) => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const [draft, setDraft] = useState<string | null>(null)
  const commit = useLatest((): void => {
    const next = draft?.trim()
    if (next && next !== name && !others.includes(next)) onRename(next)
  })
  useEffect(() => () => commit.current(), [commit])
  return (
    <input
      ref={ref}
      data-testid={testid}
      maxLength={16}
      value={draft ?? name}
      aria-label={tr('vinylLabel.partName')}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        commit.current()
        setDraft(null)
      }}
      className={`${VINYL_FIELD} w-full pr-8`}
    />
  )
}
