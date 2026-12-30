import type { CueQuantize } from './cueQuantize'

// A file that starts mid-kick puts that kick's beat a few ms before 0, where no grid can
// hold it (rekordbox's own starts on the next beat), so the DJ sees the first kick with no
// line. Drawing it at 0 is only for the eye: snapping and saving keep the real grid. Past
// this reach the beat lies too far back for 0 to look like that kick.
export const CUT_KICK_MS = 20

export function cutFirstBeat(first: number, second: number): boolean {
  const before = first - (second - first)
  return first > 0 && before <= 0 && before >= -CUT_KICK_MS
}

export function withCutFirstBeat(
  grid: { ms: number; beat: number }[],
): { ms: number; beat: number }[] {
  if (grid.length < 2 || !cutFirstBeat(grid[0].ms, grid[1].ms)) return grid
  return [{ ms: 0, beat: grid[0].beat === 1 ? 4 : grid[0].beat - 1 }, ...grid]
}

export function quantizePoints(grid: { ms: number; beat: number }[], unit: CueQuantize): number[] {
  const downbeats = grid.filter((b) => b.beat === 1)
  const points = unit === 'bar' && downbeats.length > 0 ? downbeats : grid
  return points.map((b) => b.ms)
}
