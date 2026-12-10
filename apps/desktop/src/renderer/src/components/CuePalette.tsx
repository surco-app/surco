import { Check } from 'lucide-react'
import type React from 'react'
import { useTranslation } from 'react-i18next'
import {
  HOT_CUE_DEFAULT_INDEX,
  HOT_CUE_PICKER,
  hotCueColor,
  padLetterColor,
} from '../../../shared/rekordboxCueColors'

export function CuePalette({
  value,
  onPick,
  label,
  wide = false,
}: {
  value: number | null
  onPick: (index: number) => void
  label: (index: number) => string
  wide?: boolean
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const grid = (
    <div
      data-testid="cue-palette"
      data-columns={wide ? 8 : 4}
      className={`grid gap-1.5 ${wide ? 'w-full grid-cols-8' : 'w-max shrink-0 grid-cols-4'}`}
    >
      {HOT_CUE_PICKER.map((index) => (
        <button
          key={index}
          type="button"
          data-testid={`cue-palette-${index}`}
          aria-label={label(index)}
          aria-pressed={value === index}
          onClick={() => onPick(index)}
          style={{ backgroundColor: hotCueColor(index) }}
          className={`press flex h-6 ${wide ? 'w-full' : 'w-6'} shrink-0 items-center justify-center rounded-[3px] ${
            value === index
              ? 'ring-2 ring-[var(--color-fg)] ring-offset-1 ring-offset-[var(--color-panel)]'
              : ''
          }`}
        >
          {value === index && (
            <Check
              className="h-4 w-4"
              style={{ color: padLetterColor(hotCueColor(index)) }}
              aria-hidden="true"
            />
          )}
        </button>
      ))}
    </div>
  )
  if (wide) return grid
  return (
    <div className="flex w-max shrink-0 flex-col gap-1.5">
      {grid}
      <button
        type="button"
        data-testid="cue-palette-reset"
        onClick={() => onPick(HOT_CUE_DEFAULT_INDEX)}
        className="press rounded-md px-2 py-0.5 text-xs text-fg-dim hover:text-fg"
      >
        {tr('editor.cues.resetColour')}
      </button>
    </div>
  )
}
