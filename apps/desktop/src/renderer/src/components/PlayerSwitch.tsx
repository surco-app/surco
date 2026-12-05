import type React from 'react'
import { useTranslation } from 'react-i18next'
import { SegmentedControl } from './SegmentedControl'
import { Tooltip } from './Tooltip'

const MODES = ['list', 'player'] as const

// The tab seen as its list with the editor, or as the mix decks over its list. A tab whose
// tracks the decks cannot read keeps the switch in view, dimmed, and says why on hover.
export function PlayerSwitch({
  on,
  onChange,
  disabled = false,
  disabledReason,
}: {
  on: boolean
  onChange: (on: boolean) => void
  disabled?: boolean
  disabledReason?: string
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  return (
    <div className="relative">
      <SegmentedControl
        options={MODES}
        value={on ? 'player' : 'list'}
        onChange={(mode) => onChange(mode === 'player')}
        testidPrefix="player-switch"
        labelFor={(mode) => tr(mode === 'list' ? 'player.list' : 'player.mode')}
        label={disabled ? disabledReason : undefined}
        disabled={(mode) => disabled && mode === 'player'}
        dense
      />
      {disabled && disabledReason && <Tooltip label={disabledReason} />}
    </div>
  )
}
