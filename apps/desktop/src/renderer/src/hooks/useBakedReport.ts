import { useEffect, useRef } from 'react'
import type { BakedDials } from '../../../shared/types'
import type { TrackItem } from '../types'

// Keeps main told what each file of the list already carries, for its backups (bakedFiles.ts).
// Sent when a record changes, not on every change of the list.
export function useBakedReport(tracks: TrackItem[]): void {
  const sent = useRef<Record<string, BakedDials>>({})
  useEffect(() => {
    const baked: Record<string, BakedDials> = {}
    for (const { inputPath, inputBaked, outputPath, outputBaked } of tracks) {
      if (outputPath && outputBaked) baked[outputPath] = outputBaked
      if (inputBaked) baked[inputPath] = inputBaked
    }
    const paths = Object.keys(baked)
    if (
      paths.length === Object.keys(sent.current).length &&
      paths.every((path) => baked[path] === sent.current[path])
    )
      return
    sent.current = baked
    window.api.reportBaked(baked)
  }, [tracks])
}
