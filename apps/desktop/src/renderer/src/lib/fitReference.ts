export type FitMode = 'auto' | 'a' | 'b'

// The deck the list is scored against: the picked one; in auto the master if it holds a track,
// else the one that does. A picked deck that is empty gives nothing rather than the other deck.
export function referenceDeck(
  mode: FitMode,
  master: 'a' | 'b',
  loaded: { a: boolean; b: boolean },
): 'a' | 'b' | null {
  if (mode !== 'auto') return loaded[mode] ? mode : null
  if (loaded[master]) return master
  const other = master === 'a' ? 'b' : 'a'
  return loaded[other] ? other : null
}
