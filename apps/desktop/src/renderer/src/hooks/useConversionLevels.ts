import { useMemo } from 'react'
import type { LoudnessResult, TrimRange } from '../../../shared/types'
import { type ConversionLevels, conversionLevels, keptPart } from '../lib/quality'
import { useTrackProperties } from './useTrackProperties'
import { useWaveform, useWaveformScan } from './useWaveform'

// Every channel's peaks, undefined while they load and null when the scan has none to give.
// The scan only splits stereo files, and does not say whether the rest are mono: the wave of
// one channel is that channel's own, while a surround one is a mix.
function useLanes(inputPath: string, enabled: boolean): number[][] | null | undefined {
  const scan = useWaveformScan(inputPath, enabled)
  const unsplit = enabled && !!scan.data && scan.data.channels?.length !== 2
  const properties = useTrackProperties(inputPath, unsplit)
  const mono = unsplit && properties.data?.channels === 1
  const wave = useWaveform(inputPath, mono)
  return useMemo(() => {
    if (scan.isPending) return undefined
    if (!unsplit) return scan.data?.channels?.map((lane) => lane.peaks) ?? null
    if (properties.isPending || (mono && wave.isPending)) return undefined
    return mono && wave.data ? [wave.data.peaks] : null
  }, [scan.isPending, scan.data, unsplit, properties.isPending, mono, wave.isPending, wave.data])
}

// What every announced gain is sized from, null until the measurement is in: announced from
// one reading first, the figures would change once the other lands.
export function useConversionLevels(
  inputPath: string,
  loudness: LoudnessResult | null | undefined,
  enabled: boolean,
  trim: TrimRange | undefined,
  durationSec: number | undefined,
): ConversionLevels | null {
  const lanes = useLanes(inputPath, enabled)
  return useMemo(() => {
    // Without the length there is no telling which part a cut keeps.
    if (!loudness || (trim && !durationSec)) return null
    return conversionLevels(loudness, lanes, keptPart(trim, durationSec))
  }, [loudness, lanes, trim, durationSec])
}
