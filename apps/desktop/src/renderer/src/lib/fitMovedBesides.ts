import type { RowFit } from '../hooks/useFitScores'

// The rows are scored again on every settled edit, so the Map's identity says nothing. What moves
// the order is a row other than the picked one gaining or changing its fit (an answer arriving, a
// tag read landing); a write landing on the picked track itself (an analysis, an auto-match) must
// not, or its row jumps under the DJ.
// A recompute hands back the object a row already had when its values did not change.
export function fitMovedBesides(
  held: ReadonlyMap<string, RowFit> | undefined,
  now: ReadonlyMap<string, RowFit> | undefined,
  pickedId: string | null,
): boolean {
  if (held === now) return false
  if (!held || !now || held.size !== now.size) return true
  for (const [id, row] of now) if (id !== pickedId && held.get(id) !== row) return true
  return false
}
