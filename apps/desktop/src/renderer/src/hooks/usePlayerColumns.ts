import { useMemo } from 'react'
import { type PlayerColumns, shownColumns } from '../lib/playerColumns'

// Keyed on the values, not the arrays: every settings save hands back the whole file with new
// arrays, and the list's rows are memoized on this object, so a save of anything else would
// redraw every row.
export function usePlayerColumns(
  saved: readonly string[] | undefined,
  widths: Record<string, number> | undefined,
): PlayerColumns {
  const savedKey = saved === undefined ? '' : JSON.stringify(saved)
  const widthsKey = JSON.stringify(widths ?? {})
  return useMemo(
    () => ({
      shown: shownColumns(savedKey === '' ? undefined : JSON.parse(savedKey)),
      widths: JSON.parse(widthsKey),
    }),
    [savedKey, widthsKey],
  )
}
