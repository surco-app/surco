export interface GridSignals {
  // Windows with a kick over the audit's total windows, from 0 to 1.
  heardShare: number
  // 90th percentile of how far each window's offset sits from the median offset, in ms.
  spreadP90Ms: number
  // The same over fit.fine's phases, wrapped around the beat period; half a period when there are none.
  fineP90Ms: number
  // Median offset of the last third of the windows minus that of the first third, in ms; signed.
  driftMs: number
  // Share of kick windows where the lows rise more at the beat than half a period away, from 0 to 1.
  onBeatShare: number
  // Median of that rise at the beat over the rise half a period away, signed and unbounded; the
  // denominator is floored at 0.1 so a window with no kick off the beat stays finite.
  onBeatMargin: number
}

// The thresholds that decide "sure" come from measuring these signals over the collection, and
// that measurement is not done. Until it is, nothing is sure and Surco writes no analysis at all:
// a wrong analysis rekordbox accepts is far worse than one Surco did not write. The thresholds
// will also need a separate measure of whether the track has a kick at all: none of these
// signals gives it, and a grid laid on hats alone reads as on the beat.
export function gridIsSure(_signals: GridSignals | null): boolean {
  return false
}
