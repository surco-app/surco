import { hashOf } from './autoCue/tasteTracks'
import { nearestBeat } from './cueRules'

export interface ProposalRefusal {
  track: string
  ms: number
}

const secondsOf = (track: string) => Number(track.slice(track.indexOf('@') + 1))

// rekordbox gives a track its analysed span or its whole length, and a new analysis moves the
// span: the same track can come with a length a second off the one its ✕ or lesson was named by.
export function sameRefusalTrack(a: string, b: string): boolean {
  const at = a.indexOf('@')
  return (
    at >= 0 &&
    a.slice(0, at + 1) === b.slice(0, b.indexOf('@') + 1) &&
    Math.abs(secondsOf(a) - secondsOf(b)) <= 1
  )
}

export const sameRefusal = (a: ProposalRefusal, b: ProposalRefusal) =>
  sameRefusalTrack(a.track, b.track) && a.ms === b.ms

const REFUSAL_BEATS = 4

// The part of a track's name its length does not change: enough to tell whether a track has
// any ✕ before reading it.
export function refusalPrefixOf(contentId: string): string {
  return `${hashOf(contentId).toString(36)}${hashOf(`#${contentId}`).toString(36)}@`
}

// A content id alone can name another track in another collection, so the length to the
// second goes with it; both are hashed so the file never holds a path.
export function refusalTrackOf(contentId: string, durationMs: number): string {
  return `${refusalPrefixOf(contentId)}${Math.round(durationMs / 1000)}`
}

export function refusedMsOf(
  refusals: readonly ProposalRefusal[],
  contentId: string,
  durationMs: number,
): number[] {
  const track = refusalTrackOf(contentId, durationMs)
  return refusals.filter((r) => sameRefusalTrack(r.track, track)).map((r) => r.ms)
}

// Measured in beats of the current grid, so a proposal a new analysis moves by a beat or
// two still counts as the one the DJ removed.
function sameBar(grid: readonly { ms: number }[]): (a: number, b: number) => boolean {
  if (grid.length === 0) return (a, b) => Math.abs(a - b) < 1
  const beats = grid.map((b) => b.ms)
  return (a, b) => Math.abs(nearestBeat(beats, a) - nearestBeat(beats, b)) < REFUSAL_BEATS
}

export function withoutRefused<T extends { ms: number }>(
  proposals: T[],
  refused: readonly number[],
  grid: readonly { ms: number }[],
): T[] {
  if (refused.length === 0) return proposals
  const near = sameBar(grid)
  return proposals.filter((p) => !refused.some((r) => near(p.ms, r)))
}

export function refusedUnder(
  refused: readonly number[],
  drops: readonly number[],
  grid: readonly { ms: number }[],
): number[] {
  const near = sameBar(grid)
  return refused.filter((r) => drops.some((d) => near(d, r)))
}
