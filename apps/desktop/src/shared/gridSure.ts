export interface GridSignals {
  heardShare: number
  spreadP90Ms: number
  fineP90Ms: number
  driftMs: number
  onBeatShare: number
  onBeatMargin: number
}

// The thresholds that decide "sure" come from measuring these signals over the collection, and
// that measurement is not done. Until it is, nothing is sure and Surco writes no analysis at all:
// a wrong analysis rekordbox accepts is far worse than one Surco did not write.
export function gridIsSure(_signals: GridSignals | null): boolean {
  return false
}
