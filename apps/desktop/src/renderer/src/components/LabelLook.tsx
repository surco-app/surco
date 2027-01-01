import { Scaling } from 'lucide-react'
import type React from 'react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { LABEL_FONT_SIZE, LABEL_FONT_SPACING, type LabelFont } from '../../../shared/labelFont'
import { MAX_LABEL_COPIES } from '../../../shared/labelPrinters'
import type { Settings } from '../../../shared/types'
import { computerFonts } from '../lib/vinylLabelPrint'
import { CountStepper } from './CountStepper'
import { SegmentedControl } from './SegmentedControl'
import { Select } from './Select'
import { Tooltip } from './Tooltip'
import { ICON_BUTTON } from './vinylLabelStyles'

// What a DJ changes while looking at the label, as when a count takes a second one.
export function LabelLook({
  font,
  fitting,
  fit,
  copies,
  onSave,
}: {
  font: LabelFont
  // The size that leaves this count in one label, null when none does, and whether it is set.
  fitting: number | null
  fit: boolean
  copies: number
  onSave: (patch: Partial<Settings>) => void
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
  const size = fit && fitting !== null ? fitting : font.size
  const change = (patch: Partial<LabelFont>): void => onSave({ labelFont: { ...font, ...patch } })
  return (
    <div data-testid="vinyl-look" className="flex flex-col gap-2">
      <p className="-mb-0.5 truncate text-xs text-fg-muted">{tr('vinylLabel.font')}</p>
      <Select
        fullWidth
        label={tr('vinylLabel.font')}
        testid="vinyl-font-family"
        value={font.family}
        options={[
          { value: '', label: 'HarmonyOS Sans' },
          ...offered.map((name, i) => ({ value: name, label: name, divided: i === 0 })),
        ]}
        onChange={(family) => change({ family })}
      />
      <div className="mb-1">
        <SegmentedControl
          fill
          snug
          options={['normal', 'bold'] as const}
          value={font.bold ? 'bold' : 'normal'}
          onChange={(v) => change({ bold: v === 'bold' })}
          testidPrefix="vinyl-font-weight"
          labelFor={(v) => tr(`vinylLabel.${v}`)}
          label={tr('vinylLabel.weight')}
        />
      </div>
      <Row name={tr('vinylLabel.fontSize')}>
        <button
          type="button"
          data-testid="vinyl-fit"
          aria-label={tr('vinylLabel.fit')}
          aria-pressed={fit}
          aria-disabled={fitting === null || undefined}
          onClick={() => fitting !== null && onSave({ vinylFit: !fit })}
          className={`${ICON_BUTTON} -mr-1.5 ml-auto aria-disabled:opacity-40 aria-pressed:text-[var(--color-accent)]`}
        >
          <Scaling className="h-3.5 w-3.5" aria-hidden="true" />
          <Tooltip label={tr('vinylLabel.fit')} />
        </button>
        <CountStepper
          value={size}
          shown={String(size)}
          {...LABEL_FONT_SIZE}
          onChange={(size) => onSave({ labelFont: { ...font, size }, vinylFit: false })}
          labels={{ fewer: tr('vinylLabel.fontSmaller'), more: tr('vinylLabel.fontBigger') }}
          testids={{
            fewer: 'vinyl-font-smaller',
            value: 'vinyl-font-size',
            more: 'vinyl-font-bigger',
          }}
        />
      </Row>
      <Row name={tr('vinylLabel.spacing')}>
        <CountStepper
          value={tenths}
          shown={new Intl.NumberFormat(i18n.language, {
            minimumFractionDigits: 1,
            signDisplay: 'negative',
          }).format(tenths / 10)}
          min={LABEL_FONT_SPACING.min * 10}
          max={LABEL_FONT_SPACING.max * 10}
          onChange={(next) => change({ spacing: next / 10 })}
          labels={{ fewer: tr('vinylLabel.linesCloser'), more: tr('vinylLabel.linesApart') }}
          testids={{
            fewer: 'vinyl-spacing-less',
            value: 'vinyl-spacing',
            more: 'vinyl-spacing-more',
          }}
        />
      </Row>
      <Row name={tr('vinylLabel.copies')}>
        <CountStepper
          value={copies}
          shown={String(copies)}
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
      </Row>
    </div>
  )
}

// Each number is given the same room, so the buttons of the three fall in line.
function Row({ name, children }: { name: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <div className="flex items-center justify-between gap-2 text-sm">
      <span className="-mr-1.5 truncate text-xs text-fg-muted">{name}</span>
      {children}
    </div>
  )
}
