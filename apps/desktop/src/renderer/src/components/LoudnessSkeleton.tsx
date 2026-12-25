import type React from 'react'
import { Fact, FactList } from './FactList'
import { LOUDNESS_FRAME } from './LoudnessReadout'

// The placeholder for the EBU R128 figures while the loudness pass runs. It is drawn on the
// readout's own frame and rows, so the measured figures land in their place without moving
// anything under them. Six rows: most tracks have no noise floor to show.
const BAR = 'skeleton-sweep block rounded bg-[var(--color-panel-2)]'

export function LoudnessSkeleton(): React.JSX.Element {
  return (
    <div data-testid="loudness-skeleton" className={LOUDNESS_FRAME.root}>
      <div data-testid="loudness-head" className={LOUDNESS_FRAME.head}>
        <span className={`h-2.5 w-16 ${BAR}`} />
      </div>
      <FactList testid="loudness-figures" className={LOUDNESS_FRAME.figures}>
        {['lufs', 'peak', 'range', 'crest', 'balance', 'dc'].map((id) => (
          <Fact key={id} label={<span className={`h-2.5 w-14 ${BAR}`} />}>
            <span className={`h-2.5 w-16 ${BAR}`} />
          </Fact>
        ))}
      </FactList>
    </div>
  )
}
