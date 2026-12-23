import type React from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { NormalizeConfig, NormalizeMode } from '../../../shared/types'
import { LOUDNESS_PRESETS, PEAK_PRESETS } from '../lib/normalizePresets'
import { NumberField } from './NumberField'
import { SegmentedControl } from './SegmentedControl'

interface Props {
  value: NormalizeConfig
  onChange: (next: NormalizeConfig) => void
}

type Option = 'none' | 'peak' | 'streaming' | 'club' | 'custom'
type ActiveMode = Exclude<NormalizeMode, 'none'>

const OPTIONS: Option[] = ['none', 'peak', 'streaming', 'club', 'custom']
const MODES: ActiveMode[] = ['loudness', 'peak']
const [STREAMING, CLUB] = LOUDNESS_PRESETS
const [SAFE_PEAK] = PEAK_PRESETS
const LOUDNESS_OPTIONS = [STREAMING, CLUB]

const numbersOf = (c: NormalizeConfig): string =>
  `${c.mode}|${c.targetLufs}|${c.truePeakDb}|${c.peakDb}`

function optionOf({ mode, targetLufs, truePeakDb, peakDb }: NormalizeConfig): Option {
  if (mode === 'none') return 'none'
  if (mode === 'peak') return peakDb === SAFE_PEAK.peak ? 'peak' : 'custom'
  return LOUDNESS_OPTIONS.find((p) => p.lufs === targetLufs && p.tp === truePeakDb)?.id ?? 'custom'
}

// The editor's picker: one click on the first row is one result, and the second row holds
// the numbers behind it. Settings keeps NormalizeControls.
export function NormalizePicker({ value, onChange }: Props): React.JSX.Element {
  const { t: tr } = useTranslation()
  const off = value.mode === 'none'
  const [lastMode, setLastMode] = useState<ActiveMode>(
    value.mode === 'none' ? 'loudness' : value.mode,
  )
  if (value.mode !== 'none' && value.mode !== lastMode) setLastMode(value.mode)
  const mode = value.mode === 'none' ? lastMode : value.mode
  // Custom is remembered with the mode and numbers it was picked over: a value with others
  // is read on its own, and Custom lights again if those same ones come back, unless another
  // option was picked in between.
  const [custom, setCustom] = useState<string | null>(null)
  const lit = !off && custom === numbersOf(value) ? 'custom' : optionOf(value)

  function tune(patch: Partial<NormalizeConfig>): void {
    const next = { ...value, ...patch }
    setCustom(numbersOf(next))
    onChange(next)
  }

  function pick(option: Option): void {
    if (option === 'custom') {
      tune({ mode })
      return
    }
    setCustom(null)
    if (option === 'none') onChange({ ...value, mode: 'none' })
    else if (option === 'peak') onChange({ ...value, mode: 'peak', peakDb: SAFE_PEAK.peak })
    else {
      const { lufs, tp } = option === 'club' ? CLUB : STREAMING
      onChange({ ...value, mode: 'loudness', targetLufs: lufs, truePeakDb: tp })
    }
  }

  // Both groups share one grid cell so the row is as tall as the taller one whatever is
  // picked: the wave above must not move.
  const group = (of: ActiveMode): { className: string; inert: boolean } => ({
    className: `col-start-1 row-start-1 flex flex-wrap items-center gap-x-4 gap-y-2 ${mode === of ? '' : 'invisible'}`,
    inert: mode !== of,
  })

  const checkbox = (
    key: 'peakPerChannel' | 'removeDcOffset',
    testid: string,
    label: string,
    disabled: boolean,
  ): React.JSX.Element => (
    <label
      // Under Off the row already dims everything in it.
      className={`flex items-center gap-1.5 text-xs text-fg-muted ${disabled ? '' : 'cursor-pointer'} ${disabled && !off ? 'opacity-40' : ''}`}
    >
      <input
        type="checkbox"
        data-testid={testid}
        checked={value[key] === true}
        disabled={disabled}
        onChange={(e) => onChange({ ...value, [key]: e.target.checked })}
        className="h-4 w-4 shrink-0 accent-[var(--color-accent)]"
      />
      {label}
    </label>
  )

  return (
    <div className="flex flex-col gap-2">
      <SegmentedControl
        options={OPTIONS}
        value={lit}
        onChange={pick}
        testidPrefix="normalize-option"
        label={tr('normalize.title')}
        labelFor={(option) => {
          if (option === 'none') return tr('normalize.mode.none')
          if (option === 'peak') return tr('normalize.option.peak')
          return tr(`normalize.preset.${option}`)
        }}
      />
      {/* The row dims as a whole: without the override its disabled segments would be
          dimmed a second time. */}
      <div
        data-testid="normalize-detail"
        className={`flex flex-wrap items-center gap-x-4 gap-y-2 ${off ? 'opacity-40 [&_button[aria-disabled]]:opacity-100' : ''}`}
      >
        <SegmentedControl
          options={MODES}
          value={mode}
          onChange={(next) => tune({ mode: next })}
          disabled={() => off}
          dense
          testidPrefix="normalize-mode"
          label={tr('normalize.picker.mode')}
          labelFor={(of) => tr(`normalize.mode.${of}`)}
        />
        <div className="grid">
          <div data-testid="normalize-fields-loudness" {...group('loudness')}>
            <NumberField
              inline
              unit="LUFS"
              testid="normalize-target-lufs"
              label={tr('normalize.picker.target')}
              min={-70}
              max={-5}
              value={value.targetLufs}
              onChange={(targetLufs) => tune({ targetLufs })}
              disabled={off}
            />
            <NumberField
              inline
              unit="dBTP"
              testid="normalize-true-peak"
              label={tr('normalize.picker.ceiling')}
              min={-9}
              max={0}
              value={value.truePeakDb}
              onChange={(truePeakDb) => tune({ truePeakDb })}
              disabled={off}
            />
          </div>
          <div data-testid="normalize-fields-peak" {...group('peak')}>
            <NumberField
              inline
              unit="dBFS"
              testid="normalize-peak"
              label={tr('normalize.mode.peak')}
              value={value.peakDb}
              onChange={(peakDb) => tune({ peakDb })}
              disabled={off}
            />
          </div>
        </div>
        {checkbox(
          'peakPerChannel',
          'normalize-peak-per-channel',
          tr('normalize.picker.perChannel'),
          off || mode !== 'peak',
        )}
        {checkbox('removeDcOffset', 'normalize-remove-dc', tr('normalize.picker.removeDc'), off)}
      </div>
    </div>
  )
}
