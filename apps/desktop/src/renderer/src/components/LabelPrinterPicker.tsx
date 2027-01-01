import type React from 'react'
import { Fragment, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  type LabelPrinter,
  type LabelSize,
  MAX_LABEL_COPIES,
  MAX_LABEL_MM,
  MIN_LABEL_MM,
  SYSTEM_PRINTER_ID,
  sameSize,
  usualSizes,
  validLabelSide,
} from '../../../shared/labelPrinters'
import type { Settings } from '../../../shared/types'
import { hasBluetooth } from '../lib/vinylLabelPrint'
import { CountStepper } from './CountStepper'
import { Select } from './Select'
import { VINYL_FIELD } from './vinylLabelStyles'

const FIND = 'find'
const OTHER = 'other'
const sizeName = ({ across, along }: LabelSize): string => `${across} × ${along}`

// Which printer the label goes to and what roll it has in. A printer is looked for once: after
// that Surco knows its name, and only holds it while a label is printed.
export function LabelPrinterPicker({
  printers,
  printer,
  copies,
  busy,
  finding,
  onSave,
  onFind,
}: {
  printers: LabelPrinter[]
  printer: LabelPrinter
  copies: number
  // A label is on its way, and the printers take one connection at a time.
  busy: boolean
  finding: boolean
  onSave: (patch: Partial<Settings>) => void
  onFind: () => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const sizes = usualSizes(printer)
  const [byHand, setByHand] = useState(false)
  const other = byHand || !sizes.some((s) => sameSize(s, printer.size))

  const nameOf = (p: LabelPrinter): string => {
    if (p.id === SYSTEM_PRINTER_ID) return tr('vinylLabel.systemPrinter')
    const name = `Niimbot ${p.model.replaceAll('_', ' ')}`
    // Two of the same model are told apart by the end of their serial number.
    const twins = printers.filter((q) => q.model === p.model).length > 1
    return twins ? `${name} ${p.id.slice(-4)}` : name
  }

  const resize = (size: LabelSize): void =>
    onSave({
      labelPrinters: printers.map((p) => (p.id === printer.id ? { ...p, size } : p)),
      labelPrinter: printer.id,
    })

  return (
    <>
      <p className="mb-1.5 truncate text-xs text-fg-muted">{tr('vinylLabel.printer')}</p>
      <div className="mb-4">
        <Select
          fullWidth
          label={tr('vinylLabel.printer')}
          testid="vinyl-printer"
          value={printer.id}
          shown={finding ? tr('vinylLabel.finding') : undefined}
          options={[
            ...printers.map((p) => ({ value: p.id, label: nameOf(p), note: sizeName(p.size) })),
            ...(hasBluetooth()
              ? [
                  {
                    value: FIND,
                    label: tr('vinylLabel.findPrinters'),
                    divided: true,
                    disabled: finding || busy,
                  },
                ]
              : []),
          ]}
          onChange={(id) => {
            setByHand(false)
            if (id === FIND) return onFind()
            onSave({ labelPrinter: id })
          }}
        />
      </div>
      <p className="mb-1.5 truncate text-xs text-fg-muted">{tr('vinylLabel.size')}</p>
      <Select
        fullWidth
        label={tr('vinylLabel.size')}
        testid="vinyl-size"
        value={other ? OTHER : sizeName(printer.size)}
        shown={`${sizeName(printer.size)} mm`}
        options={[
          ...sizes.map((s) => ({ value: sizeName(s), label: `${sizeName(s)} mm` })),
          { value: OTHER, label: tr('vinylLabel.otherSize'), divided: true },
        ]}
        onChange={(name) => {
          const size = sizes.find((s) => sizeName(s) === name)
          setByHand(!size)
          if (size) resize(size)
        }}
      />
      {other && (
        <div className="mt-2 flex items-center gap-2 text-sm text-fg-muted">
          {(['across', 'along'] as const).map((side) => (
            // Another printer brings its own size.
            <Fragment key={`${printer.id} ${side}`}>
              {side === 'along' && '×'}
              <MillimetreField
                side={side}
                value={printer.size[side]}
                onChange={(mm) => resize({ ...printer.size, [side]: mm })}
              />
            </Fragment>
          ))}
          mm
        </div>
      )}
      <div className="mt-4 flex items-center justify-between gap-2 text-sm">
        <span className="truncate text-xs text-fg-muted">{tr('vinylLabel.copies')}</span>
        <CountStepper
          value={copies}
          min={1}
          max={MAX_LABEL_COPIES}
          onChange={(labelCopies) => onSave({ labelCopies })}
          labels={{ fewer: tr('vinylLabel.copyLess'), more: tr('vinylLabel.copyMore') }}
          testids={{
            fewer: 'vinyl-copies-less',
            value: 'vinyl-copies',
            more: 'vinyl-copies-more',
          }}
        />
      </div>
    </>
  )
}

// What is being written is kept as it is, and becomes the size once it is one.
function MillimetreField({
  side,
  value,
  onChange,
}: {
  side: 'across' | 'along'
  value: number
  onChange: (mm: number) => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const [text, setText] = useState(String(value))
  return (
    <input
      type="number"
      data-testid={`vinyl-size-${side}`}
      aria-label={tr(`vinylLabel.${side}`)}
      min={MIN_LABEL_MM}
      max={MAX_LABEL_MM}
      value={text}
      onChange={(e) => {
        setText(e.target.value)
        const mm = Number(e.target.value)
        if (validLabelSide(mm)) onChange(mm)
      }}
      onBlur={() => setText(String(value))}
      className={`${VINYL_FIELD} w-0 min-w-0 flex-1`}
    />
  )
}
