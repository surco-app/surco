import type React from 'react'
import { useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { NormalizeConfig, NormalizeMode } from '../../../shared/types'
import { LOUDNESS_PRESETS, PEAK_PRESETS } from '../lib/normalizePresets'
import { handVolume, wholeSideVolume } from '../lib/sides'
import { NumberField } from './NumberField'
import { SegmentedControl } from './SegmentedControl'

interface Props {
  value: NormalizeConfig
  // `tuned` holds only what was set by hand, which outlives this track. A one-click option
  // passes none: the figures it carries are not ones the user chose.
  onChange: (next: NormalizeConfig, tuned?: Partial<NormalizeConfig>) => void
  // The track is a song cut from a vinyl side, which can also go by the volume of all of it.
  inSide?: boolean
  // Options and numbers on one line while they fit, for the foot of the whole window.
  inline?: boolean
}

type Option = 'none' | 'peak' | 'streaming' | 'club' | 'custom' | 'whole'
type ActiveMode = Exclude<NormalizeMode, 'none'>

const OPTIONS: Option[] = ['none', 'peak', 'streaming', 'club', 'custom']
const SONG_OPTIONS: Option[] = [...OPTIONS, 'whole']
const [STREAMING, CLUB] = LOUDNESS_PRESETS
const [SAFE_PEAK] = PEAK_PRESETS
const LOUDNESS_OPTIONS = [STREAMING, CLUB]

const numbersOf = (c: NormalizeConfig): string =>
  `${c.mode}|${c.targetLufs}|${c.truePeakDb}|${c.peakDb}`

const loudnessOptionOf = ({ targetLufs, truePeakDb }: NormalizeConfig) =>
  LOUDNESS_OPTIONS.find((p) => p.lufs === targetLufs && p.tp === truePeakDb)

function optionOf(value: NormalizeConfig): Option {
  const { mode, peakDb } = value
  if (mode === 'none') return 'none'
  if (mode === 'peak') return peakDb === SAFE_PEAK.peak ? 'peak' : 'custom'
  return loudnessOptionOf(value)?.id ?? 'custom'
}

// The editor's picker: one click on an option is one result, and under it go the numbers
// behind it. The option also says by what the track is matched, so nothing else asks.
// Settings keeps NormalizeControls.
export function NormalizePicker({
  value,
  onChange,
  inSide = false,
  inline = false,
}: Props): React.JSX.Element {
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
  const lit =
    inSide && value.wholeSide
      ? 'whole'
      : !off && custom === numbersOf(value)
        ? 'custom'
        : optionOf(value)
  const byHand = handVolume(value)
  // The figures set by hand, here or on an earlier track. An option writes its own over them,
  // and Custom is the way back to them.
  const [own, setOwn] = useState(value)
  const seen = {
    ...own,
    ...(loudnessOptionOf(value)
      ? {}
      : { targetLufs: value.targetLufs, truePeakDb: value.truePeakDb }),
    ...(value.peakDb === SAFE_PEAK.peak ? {} : { peakDb: value.peakDb }),
  }
  if (numbersOf(seen) !== numbersOf(own)) setOwn(seen)

  const lufsRef = useRef<HTMLInputElement>(null)
  const peakRef = useRef<HTMLInputElement>(null)
  // Custom names no figure, so picking it hands over the field to type one in. From Off that
  // field is only enabled by the render the pick causes, hence the wait.
  const [caretWanted, setCaretWanted] = useState(false)
  useLayoutEffect(() => {
    if (!caretWanted || off) return
    setCaretWanted(false)
    const field = (mode === 'peak' ? peakRef : lufsRef).current
    // Without scrolling: the wave above must not move.
    field?.focus({ preventScroll: true })
    field?.select()
  }, [caretWanted, off, mode])

  function tune(patch: Partial<NormalizeConfig>): void {
    const next = { ...byHand, ...patch }
    setOwn({ ...own, ...patch })
    setCustom(numbersOf(next))
    onChange(next, patch)
  }

  function pick(option: Option): void {
    if (option === 'custom') {
      const next = { ...byHand, mode }
      if (lit !== 'custom' && mode === 'peak') next.peakDb = own.peakDb
      else if (lit !== 'custom' && !loudnessOptionOf(own)) {
        next.targetLufs = own.targetLufs
        next.truePeakDb = own.truePeakDb
      }
      setCustom(numbersOf(next))
      setCaretWanted(true)
      onChange(next)
      return
    }
    setCustom(null)
    setCaretWanted(false)
    if (option === 'whole') onChange(wholeSideVolume(value))
    else if (option === 'none') onChange({ ...byHand, mode: 'none' })
    else if (option === 'peak') onChange({ ...byHand, mode: 'peak', peakDb: SAFE_PEAK.peak })
    else {
      const { lufs, tp } = option === 'club' ? CLUB : STREAMING
      onChange({ ...byHand, mode: 'loudness', targetLufs: lufs, truePeakDb: tp })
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
        // Ticked only while it applies: beside Off it would announce a filter nobody runs.
        checked={value[key] === true && !disabled}
        disabled={disabled}
        onChange={(e) => {
          const patch = { [key]: e.target.checked }
          onChange({ ...byHand, ...patch }, patch)
        }}
        className="h-4 w-4 shrink-0 accent-[var(--color-accent)]"
      />
      {label}
    </label>
  )

  return (
    <div className={`flex gap-y-2 ${inline ? 'flex-wrap items-center gap-x-6' : 'flex-col'}`}>
      {/* The options measure the box around them, which here is not the row they share. */}
      <div className="flex min-w-0 max-w-full flex-col">
        <SegmentedControl
          options={inSide ? SONG_OPTIONS : OPTIONS}
          value={lit}
          onChange={pick}
          testidPrefix="normalize-option"
          snug
          label={tr('normalize.title')}
          labelFor={(option) => {
            if (option === 'none') return tr('normalize.mode.none')
            if (option === 'peak') return tr('normalize.option.peak')
            if (option === 'whole') return tr('side.volume.whole')
            return tr(`normalize.preset.${option}`)
          }}
        />
      </div>
      <div
        data-testid="normalize-detail"
        className={`flex flex-wrap items-center gap-x-4 gap-y-2 ${off ? 'opacity-40' : ''}`}
      >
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
              inputRef={lufsRef}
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
              inputRef={peakRef}
              disabled={off}
            />
          </div>
        </div>
        {/* One item of the row, so they drop to the next line together or not at all. */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {checkbox(
            'peakPerChannel',
            'normalize-peak-per-channel',
            tr('normalize.picker.perChannel'),
            off || mode !== 'peak',
          )}
          {checkbox('removeDcOffset', 'normalize-remove-dc', tr('normalize.picker.removeDc'), off)}
        </div>
      </div>
    </div>
  )
}
