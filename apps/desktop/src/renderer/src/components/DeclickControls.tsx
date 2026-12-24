import type React from 'react'
import { useTranslation } from 'react-i18next'
import type { DeclickMode, NoiseMode } from '../../../shared/types'
import { SectionSubhead } from './SectionSubhead'
import { SegmentedControl } from './SegmentedControl'

interface Props<T> {
  value: T
  onChange: (next: T) => void
  showHints?: boolean
  // The editor's form: the label and the ladder as the two cells of a row in the caller's
  // grid, so both ladders start at the same edge. The section's help explains the steps.
  inline?: boolean
}

export const MODES: readonly DeclickMode[] = ['off', 'soft', 'standard', 'strong']

// The click-repair picker, shared by Settings (global default) and the Editor
// (per-track override) exactly like NormalizeControls. Pure controlled component:
// ONE intensity ladder — off, gentle, standard, strong — each step a calibrated
// preset (see shared/declick.ts for the mapping and why the raw adeclick knobs
// are deliberately not exposed).
export function DeclickControls({
  value,
  onChange,
  showHints = true,
  inline = false,
}: Props<DeclickMode>): React.JSX.Element {
  const { t: tr } = useTranslation()
  const ladder = (
    <SegmentedControl
      options={MODES}
      value={value}
      onChange={onChange}
      testidPrefix="declick-mode"
      compact
      label={tr('declick.clicksLabel')}
      labelFor={(id) => tr(`declick.mode.${id}`)}
    />
  )
  if (inline)
    return (
      <>
        <SectionSubhead>{tr('declick.clicksLabel')}</SectionSubhead>
        <div className="min-w-0">{ladder}</div>
      </>
    )
  return (
    <div>
      <SectionSubhead className="mb-1.5">{tr('declick.clicksLabel')}</SectionSubhead>
      {ladder}
      {showHints && (
        <p data-testid="declick-mode-hint" className="mt-2 w-0 min-w-full text-xs text-fg-dim">
          {tr(`declick.modeHint.${value}`)}
        </p>
      )}
    </div>
  )
}

export const NOISE_MODES: readonly NoiseMode[] = ['off', 'soft', 'medium', 'strong']

// The background-noise ladder, built like the click one above so the two read as one
// family: the same steps, the same place for the hint. Off states what the noise is,
// since that is the moment someone is deciding whether they have it.
export function NoiseControls({
  value,
  onChange,
  showHints = true,
  inline = false,
}: Props<NoiseMode>): React.JSX.Element {
  const { t: tr } = useTranslation()
  const ladder = (
    <SegmentedControl
      options={NOISE_MODES}
      value={value}
      onChange={onChange}
      testidPrefix="declick-noise"
      compact
      label={tr('declick.noiseLabel')}
      labelFor={(id) => tr(`declick.noiseMode.${id}`)}
    />
  )
  if (inline)
    return (
      <>
        <SectionSubhead>{tr('declick.noiseLabel')}</SectionSubhead>
        <div className="min-w-0">{ladder}</div>
      </>
    )
  return (
    <div>
      <SectionSubhead className="mb-1.5">{tr('declick.noiseLabel')}</SectionSubhead>
      {ladder}
      {showHints && (
        <p data-testid="declick-noise-hint" className="mt-2 w-0 min-w-full text-xs text-fg-dim">
          {tr(`declick.noiseHint.${value}`)}
        </p>
      )}
    </div>
  )
}
