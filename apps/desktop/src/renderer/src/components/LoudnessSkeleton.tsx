import type React from 'react'
import { LOUDNESS_FRAME } from './LoudnessReadout'

// The placeholder for the EBU R128 figures while the loudness pass runs. It is drawn on the
// readout's own frame, two big figures over five small ones, so the measured figures land in
// their place without moving anything under them.
const BAR = 'skeleton-sweep rounded bg-[var(--color-panel-2)]'

export function LoudnessSkeleton(): React.JSX.Element {
  return (
    <div data-testid="loudness-skeleton" className={LOUDNESS_FRAME.root}>
      <div data-testid="loudness-head" className={LOUDNESS_FRAME.head}>
        <span className={`h-2.5 w-16 ${BAR}`} />
      </div>
      <div data-testid="loudness-main" className={LOUDNESS_FRAME.main}>
        {['lufs', 'peak'].map((id) => (
          <div key={id}>
            <div className={LOUDNESS_FRAME.label}>
              <span className={`h-2.5 w-14 ${BAR}`} />
            </div>
            <div className={`${LOUDNESS_FRAME.figure} items-center`}>
              <span className={`h-5 w-24 ${BAR}`} />
            </div>
            {id === 'peak' && (
              <div data-testid="loudness-peak-note-line" className={LOUDNESS_FRAME.note} />
            )}
          </div>
        ))}
      </div>
      <div data-testid="loudness-rest" className={LOUDNESS_FRAME.rest}>
        {['range', 'crest', 'balance', 'dc', 'noise'].map((id) => (
          <div key={id}>
            <div className={LOUDNESS_FRAME.label}>
              <span className={`h-2.5 w-12 ${BAR}`} />
            </div>
            <div className={`${LOUDNESS_FRAME.value} items-center`}>
              <span className={`h-3 w-14 ${BAR}`} />
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
