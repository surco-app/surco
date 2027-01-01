import { GripVertical, SlidersHorizontal, X } from 'lucide-react'
import type React from 'react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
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
import { Tooltip } from './Tooltip'
import { ICON_BUTTON, ROW_TOOLS, VINYL_FIELD } from './vinylLabelStyles'

// Two of the four columns the formats stand on, so every control ends where one of them does.
const HALF = 'w-[calc(50%-6px)]'
const CAPTION = 'mb-1.5 truncate text-xs text-fg-muted'
// A way of writing the label, which shows what it writes instead of saying it.
const CHOICE =
  'press rounded-lg bg-[var(--color-strip)] text-sm hover:bg-[var(--color-hover)] aria-pressed:bg-[var(--color-accent-soft)]'
// Enough of the count to see how it is written, and no more than the card holds.
const SHOWN = 3

// The record being counted when it says enough, or one made up with the DJ's own parts.
export const sampleRows = (rows: VinylRow[], parts: VinylPart[]): VinylRow[] =>
  rows.length >= SHOWN
    ? rows.slice(0, SHOWN)
    : [192, 64, 128].map((beats, i) => ({ part: parts[i % parts.length].name, beats }))

// Everything a DJ sets once: how the count is written, what a stroke is worth and their parts.
export function VinylFormatPane({
  rows,
  parts,
  block,
  format,
  own,
  children,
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
  // What prints the label, which is set once as well.
  children: React.ReactNode
  onSave: (patch: Partial<Settings>) => void
  onParts: (parts: VinylPart[]) => void
  onRename: (at: number, name: string) => void
  onProblem: (text: string | null) => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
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
      <Setting name={tr('vinylLabel.format')}>
        {/* biome-ignore lint/a11y/useSemanticElements: a set of toggles, not a form fieldset */}
        <div role="group" aria-label={tr('vinylLabel.format')} className="grid grid-cols-4 gap-3">
          {VINYL_FORMAT_IDS.map((id) => (
            <button
              key={id}
              type="button"
              data-testid={`vinyl-format-${id}`}
              aria-pressed={id === format}
              aria-label={id === 'own' ? tr('vinylLabel.own') : undefined}
              onClick={() => onSave({ vinylFormat: id })}
              className={`${CHOICE} relative flex h-20 flex-col items-start px-3 py-2.5 text-left`}
            >
              <span className="w-full overflow-hidden whitespace-pre text-ellipsis">
                {plainLabel(
                  vinylLabelText(sample, parts, block, id === 'own' ? own : VINYL_FORMATS[id]),
                )}
              </span>
              {id === 'own' && (
                <>
                  <SlidersHorizontal
                    className="absolute right-2.5 bottom-2.5 h-3.5 w-3.5 text-fg-muted"
                    aria-hidden="true"
                  />
                  <Tooltip label={tr('vinylLabel.own')} />
                </>
              )}
            </button>
          ))}
        </div>
        {format === 'own' && (
          <OwnFormat own={own} row={sample[0]} parts={parts} block={block} onSave={onSave} />
        )}
      </Setting>
      <Setting name={tr('vinylLabel.parts')}>
        <div className={HALF}>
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
      </Setting>
      <Setting name={tr('vinylLabel.block')}>
        {/* biome-ignore lint/a11y/useSemanticElements: a set of toggles, not a form fieldset */}
        <div role="group" aria-label={tr('vinylLabel.block')} className="grid grid-cols-4 gap-3">
          {VINYL_BLOCKS.map((beats) => (
            <button
              key={beats}
              type="button"
              data-testid={`vinyl-block-${beats}`}
              aria-pressed={beats === block}
              onClick={() => onSave({ vinylBlock: beats })}
              className={`${CHOICE} h-8`}
            >
              {beats}
            </button>
          ))}
        </div>
      </Setting>
      <Setting name={tr('vinylLabel.printer')}>{children}</Setting>
    </>
  )
}

const ORDERS = [
  { id: 'number-key', first: 'number', by: 'key' },
  { id: 'part-key', first: 'part', by: 'key' },
  { id: 'number-name', first: 'number', by: 'name' },
  { id: 'part-name', first: 'part', by: 'name' },
] as const
const BETWEEN = ['', ' ', '. ']
const SEPARATORS = ['-', ' / ']

// Each piece is picked by how it looks with the DJ's own first line, under the cards and on their
// columns. What is not offered is typed in the last one.
function OwnFormat({
  own,
  row,
  parts,
  block,
  onSave,
}: {
  own: VinylFormat
  row: VinylRow
  parts: VinylPart[]
  block: VinylBlock
  onSave: (patch: Partial<Settings>) => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const save = (patch: Partial<VinylFormat>): void =>
    onSave({ vinylOwnFormat: { ...own, ...patch } })
  const written = (patch: Partial<VinylFormat>): string =>
    plainLabel(vinylLabelText([row], parts, block, { ...own, ...patch }))
  const choice = (
    testid: string,
    shown: string,
    chosen: boolean,
    patch: Partial<VinylFormat>,
  ): React.JSX.Element => (
    <button
      key={testid}
      type="button"
      data-testid={testid}
      aria-pressed={chosen}
      onClick={() => save(patch)}
      className={`${CHOICE} h-8 truncate whitespace-pre px-2`}
    >
      {shown}
    </button>
  )
  return (
    <div data-testid="vinyl-own" className="mt-4 space-y-3">
      <Choices name={tr('vinylLabel.eachPart')}>
        {ORDERS.map(({ id, first, by }) =>
          choice(
            `vinyl-own-order-${id}`,
            written({ first, by }),
            own.first === first && own.by === by,
            {
              first,
              by,
            },
          ),
        )}
      </Choices>
      <Choices name={tr('vinylLabel.between')}>
        {BETWEEN.map((between, i) =>
          choice(`vinyl-own-between-${i}`, written({ between }), own.between === between, {
            between,
          }),
        )}
        <OwnText
          testid="vinyl-own-between"
          label={tr('vinylLabel.between')}
          value={own.between}
          offered={BETWEEN.includes(own.between)}
          onChange={(between) => save({ between })}
        />
      </Choices>
      <Choices name={tr('vinylLabel.nextPart')}>
        {choice('vinyl-own-lines', tr('vinylLabel.newLine'), own.lines, { lines: true })}
        {SEPARATORS.map((separator, i) =>
          choice(
            `vinyl-own-separator-${i}`,
            separator.trim(),
            !own.lines && own.separator === separator,
            { lines: false, separator },
          ),
        )}
        <OwnText
          testid="vinyl-own-separator"
          label={tr('vinylLabel.nextPart')}
          value={own.separator}
          offered={own.lines || SEPARATORS.includes(own.separator)}
          onChange={(separator) => save({ lines: false, separator })}
        />
      </Choices>
    </div>
  )
}

function Choices({
  name,
  children,
}: {
  name: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    // biome-ignore lint/a11y/useSemanticElements: a set of toggles, not a form fieldset
    <div role="group" aria-label={name}>
      <p className={CAPTION}>{name}</p>
      <div className="grid grid-cols-4 gap-3">{children}</div>
    </div>
  )
}

// Empty while one of those beside it is chosen. A text on its way to being another, as the space
// of « + », stays in the field all the same.
function OwnText({
  testid,
  label,
  value,
  offered,
  onChange,
}: {
  testid: string
  label: string
  value: string
  offered: boolean
  onChange: (text: string) => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const [typed, setTyped] = useState<string | null>(null)
  return (
    <input
      data-testid={testid}
      aria-label={label}
      placeholder={tr('vinylLabel.otherText')}
      maxLength={MAX_FORMAT_TEXT}
      value={typed ?? (offered ? '' : value)}
      onChange={(e) => {
        setTyped(e.target.value)
        onChange(e.target.value)
      }}
      onBlur={() => setTyped(null)}
      className={`${VINYL_FIELD} w-full min-w-0 text-center ${offered ? '' : 'border-[var(--color-accent)]'}`}
    />
  )
}

function Setting({
  name,
  children,
}: {
  name: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <section className="grid grid-cols-[120px_minmax(0,1fr)] gap-x-4 border-t border-[var(--color-line)] py-5 first:border-t-0 first:pt-0 last:pb-0">
      <h3 className="pt-1.5 text-section font-semibold text-fg-muted">{name}</h3>
      <div className="min-w-0">{children}</div>
    </section>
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
