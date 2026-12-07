import type { RowFit } from '../hooks/useFitScores'

export type MatchReason = 'saved' | 'played' | 'sounds'

// Lista's marks: the pairs the DJ saved and plays together, and the rows that sound closest to the
// reference among the rest. The player's Encaje cell carries the sound in its score, so only Lista
// asks for the wave. A row keeps the surest reason it has.
export function listReasons(
  fit: ReadonlyMap<string, RowFit>,
  limit: number,
): ReadonlyMap<string, MatchReason> {
  const reasons = new Map<string, MatchReason>()
  const heard: [string, number][] = []
  for (const [id, { history, sound }] of fit) {
    if (history) reasons.set(id, history)
    else if (sound !== undefined) heard.push([id, sound])
  }
  heard.sort((a, b) => b[1] - a[1])
  for (const [id] of heard.slice(0, limit)) reasons.set(id, 'sounds')
  return reasons
}
