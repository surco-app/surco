import { randomUUID } from 'node:crypto'
import { access, stat } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute } from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { ipcMain } from 'electron'
import log from 'electron-log/main'
import type { AudioAnalysisIpc, CachedBatchHit, PeekableAnalyses } from '../shared/audioIpcContract'
import { errorWithKey } from '../shared/errorKeys'
import { fullDateOf, yearFromDate } from '../shared/tagFields'
import type {
  DeclickConfig,
  LoudnessResult,
  RememberedAutoMatch,
  ScanVerdict,
  SpectrumResult,
  SpectrumVerdict,
  WaveformScan,
} from '../shared/types'
import type { ActiveConversions } from './activeConversions'
import { activity } from './activity'
import {
  AUTO_MATCH_NAMESPACE,
  BPM_NAMESPACE,
  CHANNELSCAN_NAMESPACE,
  CLICKS_NAMESPACE,
  cachedAnalysis,
  FINGERPRINT_NAMESPACE,
  KEY_NAMESPACE,
  LOUDNESS_NAMESPACE,
  peekAnalysis,
  peekVerdict,
  SPECTROGRAM_NAMESPACE,
  storeAnalysis,
  WAVEFORM_NAMESPACE,
} from './analysisCache'
import { analysisCancels, createAnalysisCancelRegistry, isAbortError } from './analysisCancel'
import { analysisLimiter } from './analysisLimiter'
import { coverThumbUrlFor } from './coverThumbs'
import { AUDIO_EXTS } from './expand'
import {
  analyzeBitsUsage,
  analyzeCutoff,
  analyzeShelf,
  audioFingerprint,
  buildSpectrum,
  cacheableSpectrum,
  comparePair,
  detectTrackClicks,
  extractCover,
  extractCoverDataUrl,
  generateSpectrogram,
  limiterGlimpse,
  measureBpm,
  measureChannelScan,
  measureKey,
  measureLoudness,
  measureSideLevels,
  measureWaveform,
  measureWaveformWindow,
  peekMeta,
  probeAudio,
  probeDuration,
  probeProperties,
  readMeta,
  readMetaLight,
  readTags,
  renderDeclickRepaired,
  sameAudioThroughout,
  sourceDamaged,
  tagsFromProbe,
} from './ffmpeg'
import type { KeepAwake } from './keepAwake'
import type { MediaAccess } from './mediaAccess'
import { discardPreviewTemp, previewTempPath } from './playback'
import { getSettings, recordStat } from './settings'
import { sidePeaks } from './sidePeaks'
import { recutFiles, resplitSide, splitSide, undoResplit } from './splitSide'
import type { SurcoTrash } from './surcoTrash'
import type { TmpManifest } from './tmpManifest'

// Reports one quality probe to the activity log, grouped under its track so a sweep's
// six probes per file fold onto a single "Analizando «file»" row rather than flooding
// the feed. Wrapped around the cache-miss work only (passed as cachedAnalysis' producer),
// so a cache hit — which does no ffmpeg — emits nothing. The file's base name titles the
// group: these handlers only have the path, not the parsed artist/title.
function probe<T>(labelKey: string, inputPath: string, fn: () => Promise<T>): Promise<T> {
  return activity.track('analyze', labelKey, fn, {
    group: inputPath,
    groupLabel: basename(inputPath),
  })
}

// A signal for the probe's ffmpeg decodes, but only for foreground ('urgent'/'high')
// requests — the selected/playing track the renderer can later disown
// (audio:cancelAnalysis) when the user browses away. 'low' background work (import
// auto-analyze, the "analyze all" sweep) gets a signal that never fires, so browsing
// across the rows a sweep is working through can never kill the sweep's own decodes.
function cancellable<T>(
  inputPath: string,
  priority: 'urgent' | 'high' | 'low',
  job: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  return priority !== 'low'
    ? analysisCancels.run(inputPath, job)
    : job(new AbortController().signal)
}

// The cachedAnalysis namespaces of every probe family, shared by the live handlers below
// and the audio:cached-batch handler so the two can never drift onto different keys for
// the same family — a batch peek under a stale namespace would silently show as a
// permanent miss instead of the warm hit the live handler already wrote.
const PROPERTIES_NAMESPACE = 'properties-v2'

// An .m4a is graded by the codec it holds (AAC or ALAC), which entries cached before the
// analysis kept it lack. Its own key measures only those files again; every other format
// keeps the analysis it has.
function spectrogramNamespace(inputPath: string): string {
  return inputPath.toLowerCase().endsWith('.m4a')
    ? `${SPECTROGRAM_NAMESPACE}-codec`
    : SPECTROGRAM_NAMESPACE
}

const META_CACHED_READS_AT_ONCE = 8

const spectrumVerdictOf = ({
  cutoffFailed: _cutoffFailed,
  image: _image,
  ...entry
}: SpectrumResult & { cutoffFailed?: boolean }): SpectrumVerdict => entry
const scanVerdictOf = (scan: WaveformScan): ScanVerdict => ({
  clipping: scan.clipped.some(Boolean),
})

const PEEK_NAMESPACES: Record<keyof PeekableAnalyses, string> = {
  spectrogram: SPECTROGRAM_NAMESPACE,
  loudness: LOUDNESS_NAMESPACE,
  clicks: CLICKS_NAMESPACE,
  bpm: BPM_NAMESPACE,
  key: KEY_NAMESPACE,
  waveform: WAVEFORM_NAMESPACE,
}

// The read-only audio analysis IPC: tags, duration, cover and the cached quality probes
// (spectrogram, loudness, properties, bpm, key, waveform). Self-contained — these handlers
// depend only on the ffmpeg helpers, the analysis cache/limiter and the stats tally, never
// on any window or session state — so they live apart from the stateful handlers in index.ts.
// allowMedia is the one exception: the declick audition renders a temp WAV the renderer
// must stream back through surco://, and the allowlist lives with the protocol in index.ts.
// The in-flight preview render, so a preset change (or an explicit cancel) can kill it.
// Deliberately NOT run through analysisLimiter like the probes around it: this is a
// full-length encode running for tens of seconds, and parking it in a limiter slot would
// stall the waveform and loudness reads the editor needs *while the user waits*.
let declickRender: { kill: (signal: string) => void } | null = null
// The last one finished. Every change of setting renders a whole track again (~50 MB for five
// minutes), so the one before goes as soon as the next is there.
let declickPreviewPath: string | null = null

// The typed face of ipcMain.handle for the analysis family: the handler's
// arguments and return are compiled against the contract table the preload
// invokes through, so a channel typo, an argument drift or a dropped REQUIRED
// field dies at tsc. See shared/audioIpcContract.ts for what this cannot catch
// (optional fields), and the passthrough tests that guard that half.
function typedHandle(handle: typeof ipcMain.handle) {
  return <K extends keyof AudioAnalysisIpc>(
    channel: K,
    handler: (
      e: IpcMainInvokeEvent,
      ...args: AudioAnalysisIpc[K]['args']
    ) => AudioAnalysisIpc[K]['result'] | Promise<AudioAnalysisIpc[K]['result']>,
  ): void => handle(channel, handler as (e: IpcMainInvokeEvent, ...args: unknown[]) => unknown)
}

// The file's own date is read whole; the Year box shows it whole only for the user who
// turned on the full release date, and the plain year to everyone else.
function withSettingsYear<T extends { year?: string }>(tags: T): T {
  if (getSettings().fullReleaseDate || !tags.year) return tags
  return { ...tags, year: yearFromDate(tags.year) }
}

function withSettingsDate<T extends { tags: { year?: string } }>(
  read: T,
): T & { fileDate?: string } {
  const fileDate = fullDateOf(read.tags.year ?? '')
  return { ...read, tags: withSettingsYear(read.tags), ...(fileDate && { fileDate }) }
}

// What a string that is no path can be in these calls.
const WORDS = new Set<string>([
  'urgent',
  'high',
  'low',
  'spectrogram',
  ...Object.keys(PEEK_NAMESPACES),
])

// The bound surco:// has (see mediaAccess.ts), as a second barrier: a compromised window must
// not have these handlers read any file on disk, by its path, by one relative to the app or by
// an address ffmpeg opens. An audio file is always let through, since a library's rows are read
// before the app plays or edits them. The calls that take a list only look their paths up in
// Surco's own cache and open none of them.
function refuseOtherFiles(isAllowed: (path: string) => boolean): typeof ipcMain.handle {
  const readable = (path: string): boolean =>
    isAllowed(path) || (isAbsolute(path) && AUDIO_EXTS.has(extname(path).toLowerCase()))
  return (channel, listener) =>
    ipcMain.handle(channel, (e, ...args) => {
      for (const arg of args)
        if (typeof arg === 'string' && !WORDS.has(arg) && !readable(arg))
          throw errorWithKey('pathNotAllowed', arg)
      return listener(e, ...args)
    })
}

export function registerAudioIpc(
  allowMedia: (path: string) => void,
  isAllowed: (path: string) => boolean,
): void {
  const handle = refuseOtherFiles(isAllowed)
  const handleAudio = typedHandle(handle)

  handle('audio:tags', async (_e, inputPath: string) => {
    try {
      return withSettingsYear(await readTags(inputPath))
    } catch (err) {
      // A file ffmpeg can't read at all (a malformed header the repair pass couldn't
      // fix) shouldn't reject the whole metadata read — that rejection also discarded
      // the duration and cover read alongside it. Degrade to empty tags so the row
      // keeps its name-parsed fields, and log one concise line rather than ffmpeg's
      // full stderr dump.
      log.warn('audio:tags failed; using empty tags', inputPath, String(err))
      return tagsFromProbe({})
    }
  })

  handle('audio:duration', (_e, inputPath: string) => probeDuration(inputPath))

  // Import reads tags, duration and cover together so a big drop spawns two processes
  // per track (one ffprobe + one ffmpeg) instead of four across three separate calls.
  // readMeta swallows a probe failure into an empty result, so it never rejects.
  // The embedded cover crosses as a short URL to its copy on disk (see coverThumbs.ts),
  // never as the base64 the renderer used to keep in every track's state.
  handle('audio:meta', async (_e, inputPath: string) => {
    const read = await readMeta(inputPath)
    const meta = withSettingsDate(read)
    if (!meta.cover) return meta
    return {
      ...meta,
      cover: { ...meta.cover, thumbUrl: await coverThumbUrlFor(meta.cover.thumbUrl) },
    }
  })

  handle('audio:metaLight', async (_e, inputPath: string) => {
    const read = await readMetaLight(inputPath)
    const meta = withSettingsDate(read)
    if (!meta.cover) return meta
    return {
      ...meta,
      cover: { ...meta.cover, thumbUrl: await coverThumbUrlFor(meta.cover.thumbUrl) },
    }
  })

  // The rows a list adds whose read is already on disk, answered in one round trip: a
  // reopened library of thousands went through the import queue one read at a time and
  // kept the list reading for minutes. A miss is left out and never read here. A few
  // entries are read at a time: each is a whole file in memory, and thousands at once
  // (8,272 Traktor tracks carrying ~470 KB each) exhausted the main process.
  // The rows on screen go ahead of what is asked of the same disk in the background.
  handle(
    'audio:metaCached',
    async (_e, rows: { path: string; light: boolean }[], onScreen?: boolean) => {
      const hits = new Map<string, unknown>()
      let next = 0
      const worker = async (): Promise<void> => {
        while (next < rows.length) {
          const { path, light } = rows[next++]
          const read = await (onScreen
            ? peekMeta(path, light, { urgent: true })
            : peekMeta(path, light))
          if (!read) continue
          const meta = withSettingsDate(read)
          if (!meta.cover) {
            hits.set(path, meta)
            continue
          }
          const thumbUrl = await coverThumbUrlFor(meta.cover.thumbUrl)
          hits.set(path, { ...meta, cover: { ...meta.cover, thumbUrl } })
        }
      }
      await Promise.all(Array.from({ length: META_CACHED_READS_AT_ONCE }, worker))
      return Object.fromEntries(hits)
    },
  )

  handle('audio:cover', async (_e, inputPath: string) => {
    const cover = await extractCover(inputPath)
    return cover && { ...cover, thumbUrl: await coverThumbUrlFor(cover.thumbUrl) }
  })
  handle('audio:coverFull', (_e, inputPath: string) => extractCoverDataUrl(inputPath))

  handleAudio(
    'audio:spectrogram',
    async (_e, inputPath: string, priority: 'high' | 'low' = 'low') => {
      try {
        // Cache only a clean run: a cutoff failure yields a valid image but a null
        // cutoff, and we'd rather retry that next open than pin it for the file's life.
        // The whole entry crosses the IPC, minus the cache's own bookkeeping
        // flag. A field-by-field projection here once stranded everything added
        // after it (the measured evidence, the bits verdict): a fresh analysis
        // reached the renderer without those fields while the cached-batch warm
        // path returned the full entry, so their lines showed up late or only
        // after clearing and re-adding files. Spreading keeps every future
        // SpectrumBuild field flowing without this handler knowing about it.
        const { cutoffFailed: _cutoffFailed, ...spectrum } = await cachedAnalysis(
          // Namespace carries the palette and the cutoff-algorithm generation, so
          // changing either invalidates entries cached under the previous one — they
          // regenerate on next open instead of serving stale colors or verdicts. v7
          // switches the image to a grayscale intensity map (recolored per theme in the
          // renderer), so older colored entries regenerate. v8 adds the FFT-band knee
          // (catches codec walls the biquad pass smears below its threshold). v9 dropped the
          // 2× intensity gain. v10 restores the full 120 dB range (v9's 60 dB clip hid the
          // HF transients Spek shows reaching ~22 kHz) and moves the "dead = background" job
          // to the recolor ramp's Spek-style low-end fade. v11 renders the image 320 px tall
          // (was 280) to match the taller panel so it is not upscaled. v12 catches a fake 320
          // whose HF spikes hide its wall behind the top-edge knee guard — the cached verdict
          // changed (Good→Bad), so old entries must regenerate to pick it up. v13 reports
          // full-band high-rate audio (96 kHz) at the ~22 kHz probed ceiling instead of the
          // 48 kHz Nyquist, so cutoffHz changed for those files and old entries must regenerate.
          // v14 measures the bands by FFT instead of a bandpass filter bank, whose own rolloff
          // was reading ~11 dB of fall into a flat spectrum: it invented walls in genuine
          // masters and hid real ones (a track cut at 14 kHz still read as 20 kHz). Every
          // cached verdict came from that probe, so all of them must be measured again.
          // v15 confirms a coarse knee against the fine bands before calling it a codec
          // wall: a quiet, dithery top end averaged into 1 kHz buckets read as an 8–14 dB
          // step, and clean CD rips were cached as "Lossy source". Those verdicts flip to
          // Good, so old entries must regenerate. v16 asks the roughness pass for a run of
          // rises, not one: a single harmonic bump was read as a saw-tooth of patches and
          // clean rips came back "Reprocessed". Those verdicts change, so regenerate.
          // v17 holds the shelf pass's FFT knee to the same fine-band wall check as the
          // codec pass: it read a mastering rolloff on a loud master as a codec wall and
          // called a clean FLAC "Lossy source". Those verdicts change, so regenerate.
          // v22 caps the drawn range at 24 kHz: a hi-res file was drawn to its own Nyquist
          // (96 kHz at 192 kHz), squashing the audible band into the bottom fifth of the
          // panel. Those images change, and older entries carry no imageTopHz, so they must
          // regenerate rather than be read against an axis their picture never used.
          spectrogramNamespace(inputPath),
          inputPath,
          () =>
            probe('activity.probeSpectrogram', inputPath, () =>
              cancellable(inputPath, priority, async (signal) => {
                // buildSpectrum fans its three decodes out in parallel, so wrapping the whole
                // call in one limiter slot let it run 3 ffmpeg under a budget meant for 1 — a
                // quality sweep then put ~3× the intended decodes on the cores. Instead each
                // pass takes its own slot, so the limiter counts them honestly and caps the
                // real ffmpeg count; buildSpectrum holds no slot itself, so the passes still
                // overlap when slots are free (no single-track latency hit) and none waits on a
                // slot it's also holding (no deadlock).
                const built = await buildSpectrum(inputPath, {
                  probe: probeAudio,
                  spectrogram: (i, rate) =>
                    analysisLimiter.run(
                      () => generateSpectrogram(i, rate, signal),
                      priority,
                      signal,
                    ),
                  cutoff: (i, sr) =>
                    analysisLimiter.run(() => analyzeCutoff(i, sr, signal), priority, signal),
                  shelf: (i, sr) =>
                    analysisLimiter.run(() => analyzeShelf(i, sr, signal), priority, signal),
                  bits: (i) =>
                    analysisLimiter.run(() => analyzeBitsUsage(i, signal), priority, signal),
                  damaged: (i) =>
                    analysisLimiter.run(() => sourceDamaged(i, signal), priority, signal),
                })
                // This producer only runs on a cache miss (disk cache hits return above, and
                // the renderer's React Query cache dedups repeats), so bumping here counts
                // each track's quality analysis exactly once for the Stats tab.
                recordStat('analyzed')
                // Log the pass failures here, on the live compute only. A cutoff failure
                // still yields a usable spectrogram, so log it (with ffmpeg's stderr)
                // rather than reject — the only trace when it breaks on a machine we
                // can't reach, e.g. Windows. The shelf probe is a best-effort secondary
                // signal: a failure just means no shelf verdict. An aborted pass is not
                // a failure: the user browsed away. The errors are stripped from the
                // cached value (see cacheableSpectrum), so a hit can never re-log them.
                if (built.cutoffError && !isAbortError(built.cutoffError))
                  log.error('audio:spectrogram cutoff analysis failed', built.cutoffError)
                if (built.shelfError && !isAbortError(built.shelfError))
                  log.error('audio:spectrogram shelf analysis failed', built.shelfError)
                return cacheableSpectrum(built)
              }),
            ),
          (b) => !b.cutoffFailed,
        )
        await peekVerdict(spectrogramNamespace(inputPath), inputPath, spectrumVerdictOf).catch(
          () => null,
        )
        return spectrum
      } catch (err) {
        if (!isAbortError(err)) log.error('audio:spectrogram failed', err)
        throw err
      }
    },
  )

  handleAudio('audio:peek', async (_e, family, inputPath) => {
    const hit = await peekAnalysis<PeekableAnalyses[typeof family] & { cutoffFailed?: boolean }>(
      family === 'spectrogram' ? spectrogramNamespace(inputPath) : PEEK_NAMESPACES[family],
      inputPath,
    )
    if (!hit) return null
    const { cutoffFailed: _cutoffFailed, ...entry } = hit
    return entry
  })

  handleAudio('audio:recallAutoMatches', async (_e, paths) => {
    const kept = await Promise.all(
      paths.map((p) => peekAnalysis<RememberedAutoMatch>(AUTO_MATCH_NAMESPACE, p)),
    )
    return Object.fromEntries(paths.flatMap((p, i) => (kept[i] ? [[p, kept[i]]] : [])))
  })

  handleAudio('audio:rememberAutoMatch', (_e, inputPath, verdict) =>
    storeAnalysis(AUTO_MATCH_NAMESPACE, inputPath, verdict).then(() => null),
  )

  handleAudio('audio:loudness', async (_e, inputPath: string, priority: 'high' | 'low' = 'low') => {
    try {
      return await cachedAnalysis(LOUDNESS_NAMESPACE, inputPath, () =>
        probe('activity.probeLoudness', inputPath, () =>
          cancellable(inputPath, priority, (signal) =>
            analysisLimiter.run(() => measureLoudness(inputPath, signal), priority, signal),
          ),
        ),
      )
    } catch (err) {
      if (!isAbortError(err)) log.error('audio:loudness failed', err)
      return null
    }
  })

  handleAudio(
    'audio:fingerprint',
    async (_e, inputPath: string, priority: 'high' | 'low' = 'low') => {
      try {
        return await cachedAnalysis(FINGERPRINT_NAMESPACE, inputPath, () =>
          cancellable(inputPath, priority, (signal) =>
            analysisLimiter.run(() => audioFingerprint(inputPath, signal), priority, signal),
          ),
        )
      } catch (err) {
        if (!isAbortError(err)) log.error('audio:fingerprint failed', err)
        return null
      }
    },
  )

  // Not cached on disk: pairs are few, and the answer changes when either file does.
  handleAudio('audio:pair', async (_e, a: string, b: string, version?: boolean) => {
    try {
      return await cancellable(a, 'low', (signal) =>
        analysisLimiter.run(() => comparePair(a, b, version === true, signal), 'low', signal),
      )
    } catch (err) {
      if (!isAbortError(err)) log.error('audio:pair failed', err)
      return null
    }
  })

  // Kept on disk, unlike the pair above: the list asks for these on its own every time the
  // tracks are loaded. The entry is keyed on both files, the second through the namespace.
  handleAudio('audio:sameAudio', async (_e, a: string, b: string) => {
    try {
      const [first, second] = [a, b].sort()
      const { mtimeMs } = await stat(second)
      return await cachedAnalysis(`same-audio-v1\0${second}\0${mtimeMs}`, first, () =>
        cancellable(first, 'low', (signal) =>
          analysisLimiter.run(() => sameAudioThroughout(first, second, signal), 'low', signal),
        ),
      )
    } catch (err) {
      if (!isAbortError(err)) log.error('audio:sameAudio failed', err)
      return null
    }
  })

  // Not cached on disk either: it is drawn only when the comparison card is opened.
  handleAudio('audio:limiterGlimpse', async (_e, worse: string, better: string, rate: number) => {
    try {
      return await cancellable(worse, 'low', (signal) =>
        analysisLimiter.run(() => limiterGlimpse(worse, better, rate, signal), 'low', signal),
      )
    } catch (err) {
      if (!isAbortError(err)) log.error('audio:limiterGlimpse failed', err)
      return null
    }
  })

  // The repair section's clicks: the count for the header pill, and the marks the wave
  // draws (and "jump to the next click" seeks to) — one detector pass, one cache entry,
  // so the number and the marks can never disagree. v2: the v1 entries hold a bare
  // count, and a stale hit would leave a track showing its pill with no marks.
  handleAudio('audio:clicks', async (_e, inputPath: string, priority: 'high' | 'low' = 'low') => {
    try {
      return await cachedAnalysis(CLICKS_NAMESPACE, inputPath, () =>
        probe('activity.probeClicks', inputPath, () =>
          analysisLimiter.run(() => detectTrackClicks(inputPath), priority),
        ),
      )
    } catch (err) {
      log.error('audio:clicks failed', err)
      return null
    }
  })

  handleAudio('audio:properties', async (_e, inputPath: string) => {
    try {
      return await cachedAnalysis(PROPERTIES_NAMESPACE, inputPath, () =>
        probe('activity.probeProperties', inputPath, () => probeProperties(inputPath)),
      )
    } catch (err) {
      log.error('audio:properties failed', err)
      return null
    }
  })

  handleAudio('audio:fileExists', (_e, path: string) =>
    access(path).then(
      () => true,
      () => false,
    ),
  )

  handleAudio('audio:bpm', async (_e, inputPath: string, priority: 'high' | 'low' = 'low') => {
    try {
      // Unlike a null loudness (a parse failure worth retrying), a null here is
      // a real measurement — beatless material, or a corrupt file whose decode
      // overruns its buffer ceiling on every attempt (see decodeAnalysisPcm) —
      // so it is cached too; only a transient decode error (which throws) is
      // left uncached for a later retry.
      return await cachedAnalysis(
        BPM_NAMESPACE,
        inputPath,
        () =>
          probe('activity.probeBpm', inputPath, () =>
            analysisLimiter.run(() => measureBpm(inputPath), priority),
          ),
        () => true,
      )
    } catch (err) {
      log.error('audio:bpm failed', err)
      return null
    }
  })

  handleAudio('audio:key', async (_e, inputPath: string, priority: 'high' | 'low' = 'low') => {
    try {
      // Same caching contract as audio:bpm: a null (atonal material, or the
      // corrupt-file overrun) is a real measurement and is cached; only a
      // transient decode error retries.
      return await cachedAnalysis(
        KEY_NAMESPACE,
        inputPath,
        () =>
          probe('activity.probeKey', inputPath, () =>
            analysisLimiter.run(() => measureKey(inputPath), priority),
          ),
        () => true,
      )
    } catch (err) {
      log.error('audio:key failed', err)
      return null
    }
  })

  handleAudio(
    'audio:waveform',
    async (_e, inputPath: string, priority: 'urgent' | 'high' | 'low' = 'low') => {
      try {
        // Default shouldCache applies: a null waveform means ffmpeg decoded
        // nothing, which is worth retrying later (e.g. a file mid-download), so
        // only real envelopes are pinned.
        // Priority rides in from the caller: the player asks 'high' (the one decode a user is
        // actively waiting on, having just hit play), while the "analyze all" sweep asks 'low'
        // so its whole-crate waveform decodes don't crowd the player out of the high lane.
        // v2: results grew the per-channel lanes (WaveformResult.channels); entries
        // cached before that would pin waves with no split view forever.
        // v3: buckets went 2048 → 8192 for the ×32 zoom; older entries would pin
        // the blocky low-resolution wave the deeper zoom exists to replace.
        // v4: the clip/channel scan split into its own probe (audio:waveform-scan);
        // v3 entries carry the now-removed clipped/channels, so a rename drops them.
        // v5: results grew per-bucket rms for the two-layer draw; v4 entries have
        // no rms, so a rename re-decodes them rather than draw a body-less wave.
        // v6: the envelope now rides the native-rate scan instead of its own 4 kHz decode.
        // The 4 kHz resample rounded transients off — measured across a track, the native
        // pass reads a higher peak in 8191 of 8192 buckets — so v5 entries hold a visibly
        // flatter wave than the same file re-probed today.
        return await cachedAnalysis(WAVEFORM_NAMESPACE, inputPath, () =>
          probe('activity.probeWaveform', inputPath, () =>
            cancellable(inputPath, priority, (signal) =>
              analysisLimiter.run(() => measureWaveform(inputPath, signal), priority, signal),
            ),
          ),
        )
      } catch (err) {
        if (!isAbortError(err)) log.error('audio:waveform failed', err)
        return null
      }
    },
  )

  // The heavy native-rate clip/channel scan, split from audio:waveform so only the
  // player/compare strip pays for it. Its own cache namespace, so each entry always holds a
  // complete answer for its own contract — the peaks-only wave is never starved of marks,
  // and this is never served a wave with no scan.
  handleAudio(
    'audio:waveform-scan',
    async (_e, inputPath: string, priority: 'high' | 'low' = 'high') => {
      try {
        const scan = await cachedAnalysis(CHANNELSCAN_NAMESPACE, inputPath, () =>
          probe('activity.probeWaveform', inputPath, () =>
            // Registered for cancellation like audio:waveform: the two probes now share one
            // native decode, and it is only stopped once BOTH have gone away — so the scan
            // has to report its own departure or a browsed-past track keeps decoding.
            cancellable(inputPath, priority, (signal) =>
              analysisLimiter.run(() => measureChannelScan(inputPath, signal), priority, signal),
            ),
          ),
        )
        await peekVerdict(CHANNELSCAN_NAMESPACE, inputPath, scanVerdictOf).catch(() => null)
        return scan
      } catch (err) {
        if (!isAbortError(err)) log.error('audio:waveform-scan failed', err)
        return null
      }
    },
  )

  // Batch hydration for the track list on load: one round trip that peeks the disk
  // cache for every dropped path and returns whatever is already warm, computing
  // nothing on a miss (see peekAnalysis) — a cold library must not spawn ffmpeg for
  // every row just because the list asked. Hydrates exactly the families the list's
  // verdict dots, filter counts and loudness sort read (see tracksSnapshot.ts
  // SNAPSHOT_FAMILIES / useTracksView.ts on the renderer side): spectrogram (the quality
  // verdict), the channel scan (the clipping attention flag) and the integrated loudness
  // as its one number. The spectrogram goes without its image: the list never draws it,
  // and at ~300 KB a track it made a big reopen clone gigabytes (the
  // editor fetches the full entry when it opens the track), and the channel scan as its
  // clipping fact alone (its per-channel lanes are ~400 KB a track and only the compare
  // strip draws them). Deliberately EXCLUDES waveform-v5: its
  // peaks/rms payload is ~0.5 MB per track, feeds only the silence attention flag, and
  // that lazy probe already runs cheaply off the player/analyze-sweep paths — hydrating
  // it here would turn a big library's opening batch into a multi-MB read for a filter
  // bucket few tracks even hit. properties/bpm/key/clicks are editor-only detail
  // panels; tracksSnapshot never reads them, so they stay lazy too.
  handleAudio('audio:cached-batch', async (_e, paths: string[]) => {
    const entries = await Promise.all(
      paths.map(async (path) => {
        // Through peekVerdict: the whole entry is parsed once, then only its projection.
        const [spectrogram, scanVerdict, loudness] = await Promise.all([
          peekVerdict(spectrogramNamespace(path), path, spectrumVerdictOf),
          peekVerdict(CHANNELSCAN_NAMESPACE, path, scanVerdictOf),
          peekAnalysis<LoudnessResult>(LOUDNESS_NAMESPACE, path),
        ])
        const hit: CachedBatchHit = {}
        if (spectrogram) hit.spectrogram = spectrogram
        if (scanVerdict) hit.scanVerdict = scanVerdict
        const lufs = loudness?.integratedLufs
        if (typeof lufs === 'number' && Number.isFinite(lufs)) hit.lufs = lufs
        return [path, hit] as const
      }),
    )
    const result: Record<string, CachedBatchHit> = {}
    for (const [path, hit] of entries) {
      if (hit.spectrogram || hit.scanVerdict || hit.lufs !== undefined) result[path] = hit
    }
    return result
  })

  // The deep zoom's on-demand slice, disk-cached per quantized window: the renderer
  // snaps startSec/durSec to a viewport-sized grid (windowFor) and fixes buckets, so a
  // window's key is stable across scrolls and revisits — a bounded handful of entries
  // per track, not one per scroll pixel. Re-decoding them on every revisit was the one
  // waveform stage still paying full ffmpeg cost on a cache-warm library. No activity
  // row (it fires per scroll step — the feed would flood). Params are clamped: the
  // renderer is trusted UI, but a compromised renderer must not be able to ask for an
  // unbounded decode. 'high' like the full waveform — the user is looking right at it.
  handleAudio(
    'audio:waveformWindow',
    async (_e, inputPath: string, startSec: number, durSec: number, buckets: number) => {
      try {
        if (!Number.isFinite(startSec) || !Number.isFinite(durSec) || !Number.isFinite(buckets))
          return null
        const start = Math.max(0, startSec)
        const dur = Math.min(600, Math.max(0.05, durSec))
        const count = Math.min(4096, Math.max(16, Math.floor(buckets)))
        // The clamped params ride in the namespace so each quantized window keys its own
        // entry; the shared path+mtime hash still invalidates every window when the file
        // changes. v1: peaks+rms at WAVEFORM_SAMPLE_RATE — bump on any decode-shape change.
        const ns = `waveform-window-v1 ${start} ${dur} ${count}`
        return await cachedAnalysis(ns, inputPath, () =>
          analysisLimiter.run(() => measureWaveformWindow(inputPath, start, dur, count), 'high'),
        )
      } catch (err) {
        log.error('audio:waveformWindow failed', err)
        return null
      }
    },
  )

  // The level of a recorded side, asked once when the window that splits it opens. Not
  // cached: a recording is split once, and measuring it again takes seconds.
  handleAudio('audio:sideLevels', async (_e, inputPath: string) => {
    try {
      return await probe('activity.probeWaveform', inputPath, () =>
        cancellable(inputPath, 'high', (signal) =>
          analysisLimiter.run(() => measureSideLevels(inputPath, signal), 'high', signal),
        ),
      )
    } catch (err) {
      if (!isAbortError(err)) log.error('audio:sideLevels failed', err)
      return null
    }
  })

  // The declick audition: a 20 s excerpt holding only what the chosen repair mode
  // would remove, served back through surco:// (hence the allowMedia). Not cached —
  // the render is a couple of seconds and the renderer replays the same temp WAV
  // until the track or the mode changes. 'high': the user is actively waiting on it.
  handle('audio:declickPreview', async (e, inputPath: string, mode: DeclickConfig) => {
    // Only one preview render is ever in flight: a preset change supersedes the render
    // it invalidates rather than racing it, so the audio that lands always matches the
    // dials the user is looking at.
    declickRender?.kill('SIGKILL')
    let mine: typeof declickRender = null
    try {
      const out = await renderDeclickRepaired(
        inputPath,
        previewTempPath('wav'),
        mode,
        (done) => {
          if (!e.sender.isDestroyed()) e.sender.send('audio:declickPreviewProgress', done)
        },
        (child) => {
          mine = child
          declickRender = child
        },
        () => previewTempPath('wav'),
      )
      if (out) {
        allowMedia(out.path)
        if (declickPreviewPath) discardPreviewTemp(declickPreviewPath)
        declickPreviewPath = out.path
      }
      return out
    } catch (err) {
      log.error('audio:declickPreview failed', err)
      return null
    } finally {
      // A superseded render winds down after its successor started: clearing the handle
      // then would leave the running render with no way to be cancelled.
      if (declickRender === mine) declickRender = null
    }
  })

  handle('audio:cancelDeclickPreview', () => {
    declickRender?.kill('SIGKILL')
    declickRender = null
  })

  // Fired when a track's selection-driven analyses lost their last consumer (the user
  // browsed to another row): every 'high' probe registered for the path aborts — queued
  // ones never take a limiter slot, running ones have their ffmpeg killed — so the slots
  // go to the track the user is looking at now. Background ('low') work never registers
  // and is untouched.
  handle('audio:cancelAnalysis', (_e, inputPath: string) => {
    analysisCancels.cancel(inputPath)
  })
}

// Each split under way, and how to stop it.
const splitting = new Map<Promise<unknown>, () => void>()

export const splitsRunning = (): boolean => splitting.size > 0

// Ends once each has deleted what it wrote and its folder, which it does on its own when it is
// cancelled but not after the app is gone.
export async function stopSplits(): Promise<void> {
  const running = [...splitting.keys()]
  for (const stop of splitting.values()) stop()
  await Promise.allSettled(running)
}

// Apart from the read-only family above because it writes: splitting needs the path allowlist, a
// place among the running conversions (closing the window asks first, quitting kills it),
// the list of files a crash leaves behind, and the Mac kept awake.
export function registerSplitSideIpc(host: {
  media: Pick<MediaAccess, 'isAllowed' | 'allowAll'>
  conversions: Pick<
    ActiveConversions,
    'beginJob' | 'endJob' | 'register' | 'unregister' | 'isConverting'
  >
  tmpFiles: Pick<TmpManifest, 'track' | 'untrack'>
  keepAwake: Pick<KeepAwake, 'hold'>
  trash: Pick<SurcoTrash, 'stash' | 'restore' | 'list'>
  usedByLibraries: (paths: string[]) => Promise<boolean[]>
  noteWritten: (path: string) => Promise<unknown>
}): void {
  const handleAudio = typedHandle(ipcMain.handle)
  const splits = createAnalysisCancelRegistry()

  // Every analysis is kept by path and remembered date, and here a path can come to hold other
  // audio, so its date is asked again before the window reads the new rows.
  const noteMoved = (paths: string[]): Promise<unknown> =>
    Promise.all([...new Set(paths)].map((path) => host.noteWritten(path).catch(() => undefined)))

  // Like the repair preview, not run through analysisLimiter: it lasts as long as a
  // conversion and would hold a slot the editor's reads are waiting for.
  const asJob = async <T>(
    channel: string,
    inputPath: string,
    others: string[],
    job: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> => {
    if (![inputPath, ...others].every((path) => host.media.isAllowed(path)))
      throw errorWithKey('pathNotAllowed')
    const jobId = randomUUID()
    host.conversions.beginJob(jobId, [inputPath, ...others])
    const stop = (): void => splits.cancel(inputPath)
    host.conversions.register(jobId, stop)
    try {
      const work = host.keepAwake.hold(() =>
        splits.run(inputPath, (signal) =>
          activity.track('convert', 'activity.convert', () => job(signal), {
            labelParams: { track: basename(inputPath) },
          }),
        ),
      )
      splitting.set(work, stop)
      return await work.finally(() => splitting.delete(work))
    } catch (err) {
      if (isAbortError(err)) throw errorWithKey('conversionCancelled')
      log.error(`${channel} failed`, err)
      throw err
    } finally {
      host.conversions.unregister(jobId)
      host.conversions.endJob(jobId)
    }
  }

  // Only reads, but on a path the window names long after it opened the file, so it is held to
  // the same allowlist. Rejects instead of answering null: a conversion waits for this.
  handleAudio('audio:sidePeaks', async (_e, inputPath, pieces) => {
    if (!host.media.isAllowed(inputPath)) throw errorWithKey('pathNotAllowed')
    try {
      return await cancellable(inputPath, 'high', (signal) =>
        analysisLimiter.run(() => sidePeaks(inputPath, pieces, signal), 'high', signal),
      )
    } catch (err) {
      if (isAbortError(err)) throw errorWithKey('conversionCancelled')
      log.error('audio:sidePeaks failed', err)
      throw err
    }
  })

  handleAudio('audio:splitSide', async (_e, inputPath, pieces) => {
    const written = await asJob('audio:splitSide', inputPath, [], (signal) =>
      splitSide(inputPath, pieces, signal, host.tmpFiles),
    )
    host.media.allowAll(written)
    await noteMoved(written)
    return written
  })

  // These two move files, so none of them may belong to a job already running.
  const refuseBusy = (paths: string[]): void => {
    const busy = paths.find((path) => host.conversions.isConverting(path))
    if (busy) throw errorWithKey('writtenByAnotherJob', busy)
  }

  // The folder comes as one of the songs in it, because the allowlist holds files.
  handleAudio('audio:resplitSide', async (_e, inputPath, pieces, retire, beside) => {
    if (beside !== null && !host.media.isAllowed(beside)) throw errorWithKey('pathNotAllowed')
    refuseBusy([inputPath, ...retire])
    const { trash, usedByLibraries, tmpFiles } = host
    const folder = beside === null ? null : dirname(beside)
    const done = await asJob('audio:resplitSide', inputPath, retire, (signal) =>
      resplitSide(inputPath, pieces, retire, folder, { trash, usedByLibraries, tmpFiles }, signal),
    )
    host.media.allowAll(done.paths)
    await noteMoved([...retire, ...done.paths])
    return done
  })

  // Not stopped halfway: a cancel would leave some of the old files back and others not.
  handleAudio('audio:undoResplit', async (_e, inputPath, undo, keep) => {
    const files = recutFiles(undo)
    refuseBusy([inputPath, ...files])
    const { trash, usedByLibraries } = host
    const done = await asJob('audio:undoResplit', inputPath, files, () =>
      undoResplit(inputPath, undo, keep, { trash, usedByLibraries }),
    )
    host.media.allowAll(done.notRemoved)
    await noteMoved([...files, ...done.notRemoved])
    return done
  })

  handleAudio('audio:cancelSplitSide', (_e, inputPath) => {
    splits.cancel(inputPath)
    return undefined
  })
}
