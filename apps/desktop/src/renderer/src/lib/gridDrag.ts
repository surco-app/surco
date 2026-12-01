import type { EditableGrid } from '../../../shared/gridEdit'

// With one tempo and no zones every beat moves by the anchor's change, so one number says how
// far the audit measured on the settled grid is from the grid on screen.
export function pendingShiftMs(settled: EditableGrid | null, live: EditableGrid | null): number {
  if (!settled || !live || settled.zones || live.zones || settled.bpm !== live.bpm) return 0
  return live.anchorMs - settled.anchorMs
}
