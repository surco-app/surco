import { useMemo } from 'react'
import type { LoudnessResult } from '../../../shared/types'
import { samplePeakDb } from '../lib/quality'
import { useWaveformScan } from './useWaveform'

// The peak every announced peak gain is sized from, null until both the measurement and the
// scan are in: announced from one of them first, the figures would change once the other lands.
export function useSamplePeak(
  inputPath: string,
  loudness: LoudnessResult | null | undefined,
  enabled: boolean,
): number | null {
  const { data: scan } = useWaveformScan(inputPath, enabled)
  return useMemo(
    () => (loudness ? samplePeakDb(scan, loudness.truePeakDb) : null),
    [scan, loudness],
  )
}
