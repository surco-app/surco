import type React from 'react'
import { MEMORY_CUE_COLOR } from '../../../shared/rekordboxCueColors'

// A CALL Surco proposes, drawn in outline as an empty pad is, so it never reads as one of the
// DJ's own, which are filled. Same size and colour as the CALL it would become.
export function GhostCall({ width, height }: { width: number; height: number }): React.JSX.Element {
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      <path
        d={`M.75.75H${width - 0.75}L${width / 2} ${height - 0.75}Z`}
        fill="none"
        stroke={MEMORY_CUE_COLOR}
        strokeWidth="1.25"
        strokeLinejoin="round"
      />
    </svg>
  )
}
