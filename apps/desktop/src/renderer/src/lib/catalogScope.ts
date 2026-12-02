import type { SearchProviderId } from '../../../shared/types'

// The results column's catalogs menu writes the same list Settings does. All turns on what
// the menu offers (Beatport only with an account: without one every search would list it
// as failed). The last catalog on stays on, handed back as the same list so the caller can
// tell nothing changed: a search with no catalog to ask could only ever come back empty.
export function catalogsAfter(
  on: SearchProviderId[],
  picked: SearchProviderId | 'all',
  solo: boolean,
  offered: readonly SearchProviderId[],
): SearchProviderId[] {
  if (picked === 'all') return [...offered]
  if (solo) return [picked]
  if (!on.includes(picked)) return [...on, picked]
  return on.length > 1 ? on.filter((p) => p !== picked) : on
}
