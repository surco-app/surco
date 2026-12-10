// Measured on the grid Surco writes (ownBeatGrid), not on a grid rekordbox would lay.
export interface GridSignals {
  // How clearly the kick sits on the written beat rather than half a beat away; 0 is a coin toss.
  phaseScore: number
  // The drift correction's slope, in ms per minute; a large one means it followed fills, not kicks.
  slopeMsPerMin: number
  // Audit windows with a kick, and their share of the audit's windows less those with sound but
  // no kick; silent windows and those whose rise was too ambiguous to read stay in that total.
  kickWindows: number
  heardShare: number
  // How far each window's kick sits from the median one, in ms: median, 90th percentile, worst.
  spreadP50Ms: number
  spreadP90Ms: number
  spreadMaxMs: number
  // Kicks coming back after a gap of four beats or more, by place in the bar from Surco's 1.
  kickReturns: number[]
}

// Measured 09/12 on the locked grids of a real collection, checked on the half not used to choose:
// a gate on these signals reaches zero wrong beats, but the 1 still fails on a few tracks whose
// reference may itself be wrong, and a wrong 1 rekordbox accepts is as bad as a wrong beat.
// Until the 1 holds on every track, nothing is sure and Surco writes no analysis at all.
// Every signal but kickReturns reads against the track's own typical hit, so a grid laid on hats
// alone looks perfect: whatever opens the gate must also ask for kicks coming back.
export function gridIsSure(_signals: GridSignals | null): boolean {
  return false
}
