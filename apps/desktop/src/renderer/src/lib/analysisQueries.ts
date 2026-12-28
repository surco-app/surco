import { type QueryClient, type QueryFunctionContext, queryOptions } from '@tanstack/react-query'
import { GATED_LUFS } from './quality'

// The one definition of a per-path analysis cache entry: a probe keyed by its name and
// the input path, run once per file. Every probe hook (properties, loudness, spectrogram,
// bpm, key, waveform) builds its options here so the `[name, path]` key shape lives in a
// single place — and the eviction below keys off the same tuple — so a probe and its
// eviction can never drift onto different keys, which would probe under one key and evict
// another.
// A waveform's peaks and a spectrogram's PNG are ~0.5 MB per track, where the other probes
// are a handful of numbers. Under the queryClient's session-long default those two would
// retain every analysed track's payload until quit, so a large crate analysed end to end
// never gives the heap back — and the tracks-view's passive observers keep them alive even
// once nothing renders them. Letting them evict a few minutes after their last observer
// unmounts costs nothing on the way back: the main process still caches the result on disk,
// so a re-probe is a file read rather than a re-decode.
export const HEAVY_PROBE_GC_MS = 5 * 60 * 1_000
const HEAVY_PROBES = new Set(['waveform', 'spectrogram', 'waveformScan'])

export function analysisKey(name: string, inputPath: string): string[] {
  return [name, inputPath]
}

// How many times each path has had its reads cancelled this session.
const cancellations = new Map<string, number>()

// Counted, so a read that something else still wants is asked again (readUncancelled).
export function cancelReads(inputPath: string): void {
  cancellations.set(inputPath, (cancellations.get(inputPath) ?? 0) + 1)
  void window.api.cancelAnalysis(inputPath)
}

// Cancelling a path stops every read of it in the main process, those something still wants
// included, and a stopped read answers null like one that could not measure the file. Filed as
// that, the track would stay unmeasured for the session. So a null that a cancellation crossed
// is no answer: the read runs again if anything on screen wants it, and otherwise fails, which
// leaves nothing filed and has the next observer start over.
async function readUncancelled<T>(
  inputPath: string,
  probe: () => Promise<T>,
  context: Pick<QueryFunctionContext, 'client' | 'queryKey'>,
): Promise<T> {
  for (;;) {
    const before = cancellations.get(inputPath)
    const result = await probe()
    if (result !== null || cancellations.get(inputPath) === before) return result
    if (!context.client.getQueryCache().find({ queryKey: context.queryKey })?.isActive())
      throw new Error(`Cancelled while reading ${inputPath}`)
  }
}

export function analysisOptions<T>(name: string, inputPath: string, probe: () => Promise<T>) {
  return queryOptions({
    queryKey: analysisKey(name, inputPath),
    queryFn: (context) => readUncancelled(inputPath, probe, context),
    ...(HEAVY_PROBES.has(name) ? { gcTime: HEAVY_PROBE_GC_MS } : {}),
  })
}

// analysisOptions for the selection-driven ('high') probes: consumes the AbortSignal
// React Query fires when the fetch loses its last observer — the user browsed away
// from the track — and forwards the cancellation to the main process, which kills the
// path's in-flight ffmpeg decodes so their limiter slots go to the row now selected.
// Only the 'high' probes wire this: a background prefetch or sweep has no observers to
// lose, and its 'low' work is not registered for cancellation in main anyway.
export function cancellableAnalysisOptions<T>(
  name: string,
  inputPath: string,
  probe: () => Promise<T>,
) {
  return queryOptions({
    queryKey: [name, inputPath],
    queryFn: (context) => {
      context.signal.addEventListener('abort', () => cancelReads(inputPath), { once: true })
      return readUncancelled(inputPath, probe, context)
    },
    ...(HEAVY_PROBES.has(name) ? { gcTime: HEAVY_PROBE_GC_MS } : {}),
  })
}

// The per-path probe families the renderer caches for the whole session, on the
// queryClient premise that a given path probes to the same facts until quit. Two events
// break that premise — an in-place export rewriting the file, and a track leaving the
// list (whose cached spectrogram image would otherwise be retained forever) — and both
// must evict through here so no family is ever missed.
const ANALYSIS_QUERY_KEYS = [
  'properties',
  'loudness',
  'fingerprint',
  'spectrogram',
  'spectrumVerdict',
  'copySpectrum',
  'bpm',
  'key',
  'waveform',
  'waveVerdict',
  'waveformScan',
  'scanVerdict',
  'loudnessVerdict',
  'clicks',
  'coverFull',
  'mix-cover',
  'duration',
] as const

// One predicate pass for the whole batch: every removeQueries call scans the entire cache,
// so evicting per family and per path made clearing a big list quadratic. A copy comparison
// (['pair', a, b]) carries two paths and goes with either of them.
export function removeAnalysisQueries(client: QueryClient, inputPaths: readonly string[]): void {
  const families = new Set<unknown>(ANALYSIS_QUERY_KEYS)
  const paths = new Set<unknown>(inputPaths)
  client.removeQueries({
    predicate: ({ queryKey }) =>
      queryKey[0] === 'pair'
        ? paths.has(queryKey[1]) || paths.has(queryKey[2])
        : families.has(queryKey[0]) && paths.has(queryKey[1]),
  })
}

// The list's one-shot warm-up on import: one IPC round trip for the whole new batch,
// seeding React Query straight from whatever the main process already had on disk so the
// quality dot, clipping flag and loudness sort can render before any probe runs. Only what
// tracksSnapshot.ts's SNAPSHOT_FAMILIES reads for verdicts, filters and the sort — spectrogram,
// waveformScan and the integrated loudness — round-trip here; loadCachedAnalyses
// (audio:cached-batch) never returns the others. A path missing from the response, or missing a key,
// is left alone: no placeholder is written, so the family's normal lazy probe still runs
// for it exactly like before this hydration existed. setQueryData is skipped whenever the
// key already holds data — an instant re-drop or a hover prefetch that beat this call must
// keep its fresher in-session result, never get clobbered by a same-or-older disk entry.
// Chunked into slices of SEED_CHUNK_SIZE: a many-hundred-track reopen would otherwise
// structured-clone one tens-of-MB IPC message in a single shot. Hydration is opportunistic
// — a failure just leaves the lazy probes to fill the verdicts in, so this never rejects.
const SEED_CHUNK_SIZE = 200

export async function seedCachedAnalyses(client: QueryClient, paths: string[]): Promise<void> {
  if (paths.length === 0) return
  try {
    for (let i = 0; i < paths.length; i += SEED_CHUNK_SIZE) {
      const chunk = paths.slice(i, i + SEED_CHUNK_SIZE)
      const batch = await window.api.loadCachedAnalyses(chunk)
      for (const [path, hit] of Object.entries(batch)) {
        if (hit.spectrogram && client.getQueryData(['spectrumVerdict', path]) === undefined) {
          client.setQueryData(['spectrumVerdict', path], hit.spectrogram)
        }
        if (hit.scanVerdict && client.getQueryData(['scanVerdict', path]) === undefined) {
          client.setQueryData(['scanVerdict', path], hit.scanVerdict)
        }
        if (
          hit.lufs !== undefined &&
          client.getQueryData(['loudnessVerdict', path]) === undefined
        ) {
          client.setQueryData(['loudnessVerdict', path], hit.lufs)
        }
        // Only the whole entry, kept on disk, tells silence from a track that is just quiet.
        if (hit.lufs !== undefined && hit.lufs <= GATED_LUFS)
          void client.prefetchQuery(
            analysisOptions('loudness', path, () => window.api.loudness(path, 'low')),
          )
      }
    }
  } catch {
    // best-effort: same contract as a cache miss — the normal lazy probes fill in
  }
}
