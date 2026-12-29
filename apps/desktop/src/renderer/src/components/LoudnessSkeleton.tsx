import type React from 'react'
import { Fact, FactList } from './FactList'
import { LOUDNESS_FRAME, LOUDNESS_ROW } from './LoudnessReadout'

// The placeholder for the EBU R128 figures while the loudness pass runs. It is drawn on the
// readout's own frame and rows, so the measured figures land in their place without moving
// anything under them. Six rows: most tracks have no noise floor to show.
const BAR = 'skeleton-sweep block rounded bg-[var(--color-panel-2)]'

export function LoudnessSkeleton({ row = false }: { row?: boolean }): React.JSX.Element {
  const frame = row ? LOUDNESS_ROW : LOUDNESS_FRAME
  return (
    <div data-testid="loudness-skeleton" className={frame.root}>
      <div data-testid="loudness-head" className={frame.head}>
        <span className={`h-2.5 w-16 ${BAR}`} />
      </div>
      <FactList testid="loudness-figures" className={frame.figures} row={row}>
        {['lufs', 'peak', 'range', 'crest', 'balance', 'dc'].map((id) => (
          <Fact key={id} label={<span className={`h-2.5 w-14 ${BAR}`} />}>
            <span className={`h-2.5 w-16 ${BAR}`} />
          </Fact>
        ))}
      </FactList>
    </div>
  )
}
