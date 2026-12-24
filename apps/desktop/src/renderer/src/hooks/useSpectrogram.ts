import { type QueryClient, skipToken, type UseQueryResult, useQuery } from '@tanstack/react-query'
import type { LoudnessResult, SpectrumResult, SpectrumVerdict } from '../../../shared/types'
import { analysisKey, analysisOptions, cancellableAnalysisOptions } from '../lib/analysisQueries'
import { withSignal } from '../lib/quality'

// The one definition of a spectrogram cache entry. Four call sites share the cache —
// this hook, the hover prefetch, the analyze sweep and the list's verdict reader —
// so a single drifting copy of the key would silently fork it. The priority rides into
// the analysis limiter (not the cache key): the editor's selected track asks 'high' so
// its decode jumps ahead of a background sweep's 'low' floods; the cache it fills is the
// same one regardless, so a warmed 'low' entry serves the editor with no re-decode.
// 'high' requests are also cancellable: browsing away from the track aborts the trio of
// ffmpeg passes still decoding for it, so their slots go to the row now selected.
export function spectrogramOptions(inputPath: string, priority: 'high' | 'low' = 'low') {
  const probe = (): Promise<SpectrumResult> => window.api.spectrogram(inputPath, priority)
  return priority === 'high'
    ? cancellableAnalysisOptions('spectrogram', inputPath, probe)
    : analysisOptions('spectrogram', inputPath, probe)
}

// Where the list finds a track's verdict once the image-carrying entry above is gone: the
// query client files every spectrogram's verdict here, and a reopened library hydrates
// only this. The editor never reads it; it needs the image.
export function spectrumVerdictKey(inputPath: string) {
  return ['spectrumVerdict', inputPath] as const
}

// Computes the spectrogram (and the lossless-cutoff it implies) for one input. Keyed by
// path so it analyses once per file and revisiting never re-runs ffmpeg. Disabled when
// the Quality section is off in Settings. The cache it fills is shared: the hover
// prefetch and the "analyze all" sweep prime the same keys, so opening a warmed track
// is instant, and App's list reads every track's verdict from the same cache.
export function useSpectrogram(
  inputPath: string,
  enabled: boolean,
): UseQueryResult<SpectrumResult> {
  // The editor mounts this only for the selected track — the one the user is waiting on —
  // so it asks 'high' to preempt a background auto-match sweep's 'low' decodes.
  return useQuery({ ...spectrogramOptions(inputPath, 'high'), enabled })
}

export function cachedSpectrumOf(
  client: QueryClient,
  inputPath: string,
): SpectrumVerdict | undefined {
  return withSignal<SpectrumVerdict>(
    client.getQueryData<SpectrumResult>(spectrogramOptions(inputPath).queryKey) ??
      client.getQueryData<SpectrumVerdict>(spectrumVerdictKey(inputPath)),
    client.getQueryData<LoudnessResult | null>(analysisKey('loudness', inputPath)),
    client.getQueryData<number>(['loudnessVerdict', inputPath]),
  )
}

export function useCachedSpectrum(inputPath: string): SpectrumVerdict | undefined {
  const full = useQuery({ ...spectrogramOptions(inputPath), enabled: false }).data
  const verdict = useQuery({ queryKey: spectrumVerdictKey(inputPath), queryFn: skipToken }).data
  const loudness = useQuery({
    ...analysisOptions('loudness', inputPath, () => window.api.loudness(inputPath, 'low')),
    enabled: false,
  }).data
  const lufs = useQuery({ queryKey: ['loudnessVerdict', inputPath], queryFn: skipToken }).data
  return withSignal(
    full ?? (verdict as SpectrumVerdict | undefined),
    loudness,
    lufs as number | undefined,
  )
}
