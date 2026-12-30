import { programOf } from '../../../shared/djProgram'
import type { EditableGrid } from '../../../shared/gridEdit'
import { analysedOtherAudio } from '../../../shared/otherAudio'
import { type CueProgram, cueProgramOf } from './cuePrograms'

export type GridGateKey =
  | NonNullable<CueProgram['fixedGrid']>
  | 'editor.cues.grid.unmeasured'
  | 'editor.cues.grid.provisional'
  | 'editor.cues.grid.surcoDraft'
  | 'editor.cues.grid.varying'
  | 'editor.cues.grid.markers'
  | 'editor.cues.grid.otherAudio'

export function gridGate(input: {
  contentId: string
  read: {
    analysed: boolean
    clockLeadMs?: number | null
    analysisMs?: number
    fileMs?: number
    severalGridMarkers?: true
  }
  grid: EditableGrid | null
  onSurcoGrid: boolean
  // The draft was moved onto today's audio: its grid is of the file that plays.
  relocated?: boolean
}): GridGateKey | null {
  const { contentId, read, grid, onSurcoGrid } = input
  const rekordboxGrid = programOf(contentId) === 'rekordbox'
  const { fixedGrid } = cueProgramOf(contentId)
  // First: whatever else holds of the grid, it is not of the audio that plays.
  if (analysedOtherAudio(read) && !input.relocated) return 'editor.cues.grid.otherAudio'
  if (fixedGrid) return fixedGrid
  if (!rekordboxGrid && (read.clockLeadMs === undefined || read.clockLeadMs === null))
    return 'editor.cues.grid.unmeasured'
  if (!read.analysed) return 'editor.cues.grid.provisional'
  if (onSurcoGrid) return 'editor.cues.grid.surcoDraft'
  if (read.severalGridMarkers) return 'editor.cues.grid.markers'
  if (grid === null || (!rekordboxGrid && grid.zones)) return 'editor.cues.grid.varying'
  return null
}
