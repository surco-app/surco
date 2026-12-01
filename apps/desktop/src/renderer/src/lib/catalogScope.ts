import type { SearchProviderId } from '../../../shared/types'

// The results column keeps a list of the catalogs turned off from its own menu, not of the
// ones turned on: a catalog enabled later in Settings is searched straight away instead of
// waiting to be ticked in a second place.
export function activeCatalogs(
  enabled: SearchProviderId[],
  off: SearchProviderId[],
): SearchProviderId[] {
  if (!enabled.some((p) => off.includes(p))) return enabled
  const on = enabled.filter((p) => !off.includes(p))
  return on.length > 0 ? on : enabled
}

export function catalogsOffAfter(
  enabled: SearchProviderId[],
  off: SearchProviderId[],
  picked: SearchProviderId | 'all',
  solo: boolean,
): SearchProviderId[] {
  if (picked === 'all') return []
  if (solo) return enabled.filter((p) => p !== picked)
  if (off.includes(picked)) return off.filter((p) => p !== picked)
  const next = [...off, picked]
  return enabled.every((p) => next.includes(p)) ? off : next
}

// The menu's list outlives Settings. A catalog Settings turns off is dropped from it, so
// turning it on there again later searches it, as the newer choice.
export function catalogsOffWithin(
  enabled: SearchProviderId[],
  off: SearchProviderId[],
): SearchProviderId[] | null {
  return off.every((p) => enabled.includes(p)) ? null : off.filter((p) => enabled.includes(p))
}
