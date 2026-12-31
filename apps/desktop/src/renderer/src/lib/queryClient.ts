import { QueryClient } from '@tanstack/react-query'
import type { SpectrumResult, WaveformResult, WaveformScan } from '../../../shared/types'
import { spectrumVerdictKey } from '../hooks/useSpectrogram'
import { scanVerdictKey, waveVerdictKey } from '../hooks/useWaveform'
import { listVerdict } from './quality'
import { silentEnds } from './trim'

// The app's only async source is the main process over IPC: file probes (ffprobe,
// taglib) and Discogs lookups. A given input path probes to the same facts for the
// whole session, so queries never go stale and are kept indefinitely — the renderer
// used to mirror these results into track state precisely to avoid re-probing, and
// the cache preserves that "measure once per input" guarantee. A failed probe is
// surfaced as an error the UI renders as "unavailable" rather than retried, since a
// file ffprobe cannot read will not start reading on a retry.
//
// Every spectrogram and channel scan that lands, fetched or seeded, also files its verdict
// (the spectrum minus its image, the scan as its clipping fact) under its own key. The
// heavy entries are collected minutes after the editor stops showing them, and the list's
// quality dot and clipping flag must not go with them.
export function createQueryClient(): QueryClient {
  const client = new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: Number.POSITIVE_INFINITY,
        gcTime: Number.POSITIVE_INFINITY,
        retry: false,
        refetchOnWindowFocus: false,
        // Nearly every read is of the disk or of a DJ program. By default they would all wait for
        // the network whenever it drops, and a booth has none.
        networkMode: 'always',
        // Off by itself with the line above, and a failed search must come back with the network.
        refetchOnReconnect: true,
      },
    },
  })
  client.getQueryCache().subscribe((event) => {
    if (event.type !== 'updated' || event.action.type !== 'success') return
    const [name, path] = event.query.queryKey as [string, string]
    if (name === 'spectrogram') {
      const data = event.query.state.data as SpectrumResult | undefined
      if (!data) return
      client.setQueryData(spectrumVerdictKey(path), listVerdict(data))
    } else if (name === 'waveformScan') {
      const data = event.query.state.data as WaveformScan | null | undefined
      if (!data) return
      client.setQueryData(scanVerdictKey(path), { clipping: data.clipped.some(Boolean) })
    } else if (name === 'waveform') {
      const data = event.query.state.data as WaveformResult | null | undefined
      if (!data) return
      const ends = silentEnds(data)
      client.setQueryData(waveVerdictKey(path), {
        silence: ends !== undefined,
        ...(ends && { silentEnds: ends }),
      })
    }
  })
  return client
}
