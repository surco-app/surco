import { ALargeSmall, Fullscreen, LineHeight } from 'lucide-react'
import type React from 'react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { LABEL_FONT_SIZE, LABEL_FONT_SPACING, type LabelFont } from '../../../shared/labelFont'
import type { Settings } from '../../../shared/types'
import { computerFonts } from '../lib/vinylLabelPrint'
import { CountStepper } from './CountStepper'
import { Select } from './Select'
import { Tooltip } from './Tooltip'

const OF = 'flex h-8 w-8 shrink-0 items-center justify-center text-fg-faint'
// As tall as the strip of a number beside it, and lit while it is on.
const TOGGLE =
  'press relative flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--color-strip)] text-fg-muted hover:bg-[var(--color-hover)] aria-pressed:bg-[var(--color-accent-soft)] aria-pressed:text-fg'

// How the label is written, changed while looking at it, as when a count takes a second one.
export function LabelLook({
  font,
  fitted,
  fit,
  onSave,
}: {
  font: LabelFont
  // The size the label is set at to fit in one, null when it is at the size of the font.
  fitted: number | null
  // Whether the type is set to fit in one label, and null when this count fits at no size.
  fit: boolean | null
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
  const size = fitted ?? font.size
  const change = (patch: Partial<LabelFont>): void => onSave({ labelFont: { ...font, ...patch } })
  return (
    // As the bar of a text editor, with no names.
    <div data-testid="vinyl-look" className="flex flex-col gap-2">
      {/* The font and the two things done to it at a press. */}
      <div className="flex gap-2">
        <div className="min-w-0 flex-1">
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
        </div>
        <button
          type="button"
          data-testid="vinyl-font-bold"
          aria-label={tr('vinylLabel.bold')}
          aria-pressed={font.bold}
          onClick={() => change({ bold: !font.bold })}
          className={`${TOGGLE} text-sm font-semibold`}
        >
          B
          <Tooltip label={tr('vinylLabel.bold')} />
        </button>
        <button
          type="button"
          data-testid="vinyl-fit"
          aria-label={tr('vinylLabel.fit')}
          aria-pressed={fit === true}
          aria-disabled={fit === null || undefined}
          onClick={() => fit !== null && onSave({ vinylFit: !fit })}
          className={`${TOGGLE} aria-disabled:opacity-40 aria-disabled:hover:bg-[var(--color-strip)]`}
        >
          <Fullscreen className="h-3.5 w-3.5" aria-hidden="true" />
          <Tooltip label={tr('vinylLabel.fit')} />
        </button>
      </div>
      {/* The two numbers, each after what it is of and in the same columns. */}
      <div className="flex gap-2">
        <span className={OF}>
          <ALargeSmall className="h-4 w-4" aria-hidden="true" />
        </span>
        <CountStepper
          bar={{ name: tr('vinylLabel.fontSize') }}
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
      </div>
      <div className="flex gap-2">
        <span className={OF}>
          <LineHeight className="h-4 w-4" aria-hidden="true" />
        </span>
        <CountStepper
          bar={{ name: tr('vinylLabel.spacing') }}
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
      </div>
    </div>
  )
}
