// rekordbox has no marker for the memory cue it adds on analysis, so it is told apart by
// its shape: the only cue, a CALL, on the first beat of the grid.
const AUTOMATIC_CUE_WINDOW_MS = 50

export function hasDjCues(
  cues: { ms: number; kind: number; loop?: boolean }[],
  grid: { ms: number }[],
): boolean {
  const marks = cues.filter((cue) => !cue.loop)
  const [only] = marks
  const automatic =
    marks.length === 1 &&
    only.kind === 0 &&
    grid.length > 0 &&
    Math.abs(only.ms - grid[0].ms) <= AUTOMATIC_CUE_WINDOW_MS
  return marks.length > 0 && !automatic
}
