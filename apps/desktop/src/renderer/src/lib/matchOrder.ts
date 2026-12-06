export type MatchReason = 'saved' | 'played' | 'sounds'

const GROUPS: readonly MatchReason[] = ['saved', 'played', 'sounds']

// Match lists the surest Bs first: the pairs the DJ saved, then the tracks the history pairs
// with the seed, then the engine's sound-alikes. Each file keeps the first group it is in, and
// the seed is left out, as it is already on its deck.
export function matchOrder(
  seedPath: string,
  groups: Record<MatchReason, readonly string[]>,
): { paths: string[]; reasons: ReadonlyMap<string, MatchReason> } {
  const seed = seedPath.normalize('NFC')
  const reasons = new Map<string, MatchReason>()
  for (const reason of GROUPS)
    for (const path of groups[reason]) {
      const nfc = path.normalize('NFC')
      if (nfc !== seed && !reasons.has(nfc)) reasons.set(nfc, reason)
    }
  return { paths: [...reasons.keys()], reasons }
}
