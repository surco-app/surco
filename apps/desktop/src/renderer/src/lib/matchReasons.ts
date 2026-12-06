export type MatchReason = 'saved' | 'played' | 'sounds'

const GROUPS: readonly MatchReason[] = ['saved', 'played', 'sounds']

// Why each file is a B for the seed: the pair the DJ saved, then what the history pairs with
// it, then what the engine says sounds alike. A file keeps the first reason it has, so the
// surest one wins, and the seed is left out, as it is already on its deck.
export function matchReasons(
  seedPath: string,
  groups: Record<MatchReason, readonly string[]>,
): ReadonlyMap<string, MatchReason> {
  const seed = seedPath.normalize('NFC')
  const reasons = new Map<string, MatchReason>()
  for (const reason of GROUPS)
    for (const path of groups[reason]) {
      const nfc = path.normalize('NFC')
      if (nfc !== seed && !reasons.has(nfc)) reasons.set(nfc, reason)
    }
  return reasons
}
