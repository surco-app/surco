import { useMemo } from 'react'
import { type PlayerColumns, shownColumns } from '../lib/playerColumns'

// A DJ who never picked columns gets the preview wave only if the list waves are on, so turning
// them off in Lista keeps the player calm too.
// Keyed on the values, not the arrays: every settings save hands back the whole file with new
// arrays, and the list's rows are memoized on this object, so a save of anything else would
// redraw every row.
export function usePlayerColumns(
  saved: readonly string[] | undefined,
  widths: Record<string, number> | undefined,
  listWaves: boolean,
): PlayerColumns {
  const savedKey = saved === undefined ? '' : JSON.stringify(saved)
  const widthsKey = JSON.stringify(widths ?? {})
  return useMemo(
    () => ({
      shown:
        savedKey === ''
          ? shownColumns(undefined).filter((id) => listWaves || id !== 'preview')
          : shownColumns(JSON.parse(savedKey)),
      widths: JSON.parse(widthsKey),
    }),
    [savedKey, widthsKey, listWaves],
  )
}
