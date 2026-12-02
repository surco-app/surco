import { SEARCH_PROVIDERS } from '../../../shared/defaults'
import type { SearchProviderId } from '../../../shared/types'

// The results column's catalogs menu writes the same list Settings does. The last catalog
// on stays on, handed back as the same list so the caller can tell nothing changed: a
// search with no catalog to ask could only ever come back empty.
export function catalogsAfter(
  on: SearchProviderId[],
  picked: SearchProviderId | 'all',
  solo: boolean,
): SearchProviderId[] {
  if (picked === 'all') return [...SEARCH_PROVIDERS]
  if (solo) return [picked]
  if (!on.includes(picked)) return [...on, picked]
  return on.length > 1 ? on.filter((p) => p !== picked) : on
}
