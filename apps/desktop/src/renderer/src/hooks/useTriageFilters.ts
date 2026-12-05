import { useCallback, useMemo } from 'react'
import { type AppStore, useAppStore } from '../lib/appStore'
import type { FilterSelection } from '../lib/triage'

interface TriageFilters {
  // The twelve axes bundled for the filter bar, which toggles one per click.
  filterSelection: FilterSelection
  filterActive: boolean
  // The format axis alone: the header's tally needs to clear it when the last track
  // of the filtered format leaves the list.
  formatFilter: string | null
  setFilterSelection: (next: FilterSelection) => void
  setFormatFilter: (f: string | null) => void
}

// The quality-triage filter axes, read from the store one slice each (field comments
// live in appStore) and re-bundled for the bar. Split back onto the store fields on
// write so each axis stays an independently-readable slice.
export function useTriageFilters(store: AppStore): TriageFilters {
  const qualityFilter = useAppStore(store, (s) => s.qualityFilter)
  const conversionFilter = useAppStore(store, (s) => s.conversionFilter)
  const libraryFilter = useAppStore(store, (s) => s.libraryFilter)
  const duplicatesFilter = useAppStore(store, (s) => s.duplicatesFilter)
  const attentionFilter = useAppStore(store, (s) => s.attentionFilter)
  const tagsFilter = useAppStore(store, (s) => s.tagsFilter)
  const listenFilter = useAppStore(store, (s) => s.listenFilter)
  const selectionFilter = useAppStore(store, (s) => s.selectionFilter)
  const starsFilter = useAppStore(store, (s) => s.starsFilter)
  const formatFilter = useAppStore(store, (s) => s.formatFilter)
  const keyFitsFilter = useAppStore(store, (s) => s.keyFitsFilter)
  const bpmNearFilter = useAppStore(store, (s) => s.bpmNearFilter)
  const filterSelection = useMemo<FilterSelection>(
    () => ({
      quality: qualityFilter,
      conversion: conversionFilter,
      library: libraryFilter,
      duplicates: duplicatesFilter,
      attention: attentionFilter,
      tags: tagsFilter,
      listen: listenFilter,
      selection: selectionFilter,
      stars: starsFilter,
      format: formatFilter,
      keyFits: keyFitsFilter,
      bpmNear: bpmNearFilter,
    }),
    [
      qualityFilter,
      conversionFilter,
      libraryFilter,
      duplicatesFilter,
      attentionFilter,
      tagsFilter,
      listenFilter,
      selectionFilter,
      starsFilter,
      formatFilter,
      keyFitsFilter,
      bpmNearFilter,
    ],
  )
  const filterActive =
    qualityFilter !== null ||
    conversionFilter !== null ||
    libraryFilter !== null ||
    duplicatesFilter !== null ||
    attentionFilter !== null ||
    tagsFilter !== null ||
    listenFilter !== null ||
    selectionFilter !== null ||
    starsFilter !== null ||
    formatFilter !== null ||
    keyFitsFilter !== null ||
    bpmNearFilter !== null
  const setFilterSelection = useCallback(
    (next: FilterSelection) =>
      store.setState({
        qualityFilter: next.quality,
        conversionFilter: next.conversion,
        libraryFilter: next.library,
        duplicatesFilter: next.duplicates,
        attentionFilter: next.attention,
        tagsFilter: next.tags,
        listenFilter: next.listen,
        selectionFilter: next.selection,
        starsFilter: next.stars,
        formatFilter: next.format,
        keyFitsFilter: next.keyFits,
        bpmNearFilter: next.bpmNear,
      }),
    [store],
  )
  const setFormatFilter = useCallback(
    (f: string | null) => store.setState({ formatFilter: f }),
    [store],
  )
  return { filterSelection, filterActive, formatFilter, setFilterSelection, setFormatFilter }
}
