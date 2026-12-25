import type React from 'react'
import { Fact, FactList } from './FactList'

// The placeholder shown while ffprobe reads a fresh track's technical facts. It is drawn on
// the rows of the real table, the Audio and File groups, so the facts land in their place.
const AUDIO_ROWS = 8
const FILE_ROWS = 6
const BAR = 'skeleton-sweep block rounded bg-[var(--color-panel-2)]'

function SkeletonGroup({ rows }: { rows: number }): React.JSX.Element {
  return (
    <div>
      <div className={`mb-2 h-4 w-12 ${BAR}`} />
      <FactList testid="properties-skeleton-group">
        {Array.from({ length: rows }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: static placeholder rows, never reordered
          <Fact key={i} label={<span className={`h-2.5 w-16 ${BAR}`} />}>
            <span className={`h-2.5 w-10 ${BAR}`} />
          </Fact>
        ))}
      </FactList>
    </div>
  )
}

export function PropertiesSkeleton(): React.JSX.Element {
  return (
    <div data-testid="properties-skeleton" className="mt-4 space-y-3 @container">
      <SkeletonGroup rows={AUDIO_ROWS} />
      <SkeletonGroup rows={FILE_ROWS} />
    </div>
  )
}
