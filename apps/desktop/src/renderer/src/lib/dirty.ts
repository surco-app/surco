import { sameDeclick } from '../../../shared/declick'
import { LIBRARY_PROGRAMS } from '../../../shared/djProgram'
import type { DeclickConfig, NormalizeConfig, TrimRange } from '../../../shared/types'
import type { TrackItem } from '../types'
import { TRACK_PROGRAMS } from './trackPrograms'

type SignatureFields = Pick<
  TrackItem,
  'meta' | 'outputName' | 'coverUrl' | 'coverPath' | 'trim' | 'foreignRemoved' | 'playlists'
>

// A change-detecting proxy for the cover, never the cover itself. An embedded cover is a
// ~40–110 KB base64 data URL; putting it verbatim in the signature meant stringifying that
// whole string per track on every staleness check and every debounced session save (tens of
// MB of JSON across a big crate). A data URL changes at its head or in length whenever the
// image does, so length + a short prefix distinguishes any real swap without carrying the
// payload; http/blob URLs are already short, so they pass through whole.
function coverProxy(url: string | undefined): string {
  if (!url) return ''
  if (url.startsWith('data:')) return `${url.length}:${url.slice(0, 64)}`
  return url
}

// Serializes the fields that determine the converted output. A snapshot is taken
// when a track finishes (processedSignature); when the live values diverge from
// it the track is "stale" — the file on disk no longer matches the editor, so the
// convert button returns as "Update" to write the edit.
const signatures = new WeakMap<SignatureFields, string>()

export function trackSignature(track: SignatureFields): string {
  let signature = signatures.get(track)
  if (signature === undefined) {
    signature = serializedSignature(track)
    signatures.set(track, signature)
  }
  return signature
}

function serializedSignature(track: SignatureFields): string {
  return JSON.stringify([
    track.meta,
    track.outputName ?? '',
    coverProxy(track.coverUrl),
    track.coverPath ?? '',
    // Normalized so a trim with an unset bound and an absent trim read identically.
    track.trim ? [track.trim.startSec ?? null, track.trim.endSec ?? null] : null,
    // Same normalization: an absent foreignRemoved and an empty array must read
    // identically, like the trim above.
    track.foreignRemoved ?? [],
    ...LIBRARY_PROGRAMS.flatMap((program) => {
      const { signatureTag } = TRACK_PROGRAMS[program]
      const wanted = track.playlists?.[program]?.targets
      if (!wanted) return []
      return [signatureTag ? [signatureTag, wanted] : wanted]
    }),
  ])
}

// A snapshot taken by trackSignature with its tags changed, the rest left as it was. For a
// value that arrives as part of what was read (a DJ library filling a gap the file left):
// applied to the read snapshot too, it does not show as an edit to convert. Kept beside
// trackSignature because it knows that layout.
export function withSignatureMeta(
  signature: string,
  change: (meta: TrackItem['meta']) => TrackItem['meta'],
): string {
  const [meta, ...rest] = JSON.parse(signature) as [TrackItem['meta'], ...unknown[]]
  return JSON.stringify([change(meta), ...rest])
}

export function withSignatureCover(signature: string, coverUrl: string): string {
  const [meta, outputName, , ...rest] = JSON.parse(signature) as unknown[]
  return JSON.stringify([meta, outputName, coverProxy(coverUrl), ...rest])
}

export function signatureTrim(signature: string): TrimRange | undefined {
  const trim = (JSON.parse(signature) as unknown[])[4] as [number | null, number | null] | null
  return trim ? { startSec: trim[0] ?? undefined, endSec: trim[1] ?? undefined } : undefined
}

export function withoutSignatureTrim(signature: string): string {
  const [meta, outputName, cover, coverPath, , ...rest] = JSON.parse(signature) as unknown[]
  return JSON.stringify([meta, outputName, cover, coverPath, null, ...rest])
}

// Only a done track can be stale: idle/processing/error already show a convert
// button. A done track with no snapshot (shouldn't happen) is treated as fresh.
export function isStale(track: TrackItem): boolean {
  return (
    track.status === 'done' &&
    track.processedSignature !== undefined &&
    track.processedSignature !== trackSignature(track)
  )
}

// Only the knobs the active mode actually applies: the other mode's numbers are
// inert, so touching them must not flag an update the export wouldn't change.
function normalizeEffect(cfg: NormalizeConfig): string {
  // Centring rides both modes (peak defers to its own combined filter when
  // peakRemoveDc asks, the shared stage handles it otherwise), so it belongs to
  // whichever is active — but not to 'none', where nothing normalizes and there is
  // nothing to centre. The booleans coerced so a config saved before the options
  // existed (undefined) reads identically to one with them off.
  const dc = `${!!cfg.removeDcOffset}`
  if (cfg.mode === 'loudness') return `loudness ${cfg.targetLufs} ${cfg.truePeakDb} ${dc}`
  if (cfg.mode === 'peak')
    return `peak ${cfg.peakDb} ${!!cfg.peakRemoveDc} ${!!cfg.peakPerChannel} ${dc}`
  return 'none'
}

export function sameNormalize(a: NormalizeConfig, b: NormalizeConfig): boolean {
  return normalizeEffect(a) === normalizeEffect(b)
}

// Whether the converted file was made with other normalization settings, whatever the track's
// status: one being converted again, or whose new conversion failed, still holds the old
// file. A track converted before the applied config was recorded is treated as unchanged,
// like the missing-snapshot case above.
export function normalizeChanged(track: TrackItem, current: NormalizeConfig): boolean {
  return track.processedNormalize !== undefined && !sameNormalize(track.processedNormalize, current)
}

// The normalization half of staleness: dialing a different target after an export
// must bring the Update button back exactly like a metadata edit — re-normalizing
// must not require touching a tag first. Compared against the editor's live dial
// (which isStale can't see), so the editor passes it in.
export function isNormalizeStale(track: TrackItem, current: NormalizeConfig): boolean {
  return track.status === 'done' && normalizeChanged(track, current)
}

// The click-repair half of staleness, same contract as isNormalizeStale: switching
// the intensity after an export must bring the Update button back, and a track
// converted before the applied mode was recorded is treated as fresh.
export function isDeclickStale(track: TrackItem, current: DeclickConfig): boolean {
  return (
    track.status === 'done' &&
    track.processedDeclick !== undefined &&
    !sameDeclick(track.processedDeclick, current)
  )
}

// Pending for nothing but a loudness that could not be measured in this file: trying again
// changes nothing and rewrites the file.
export function onlyUnmeasured(track: TrackItem): boolean {
  const { normalize, normalizeUnmeasured } = track
  return (
    !!normalize &&
    !!normalizeUnmeasured &&
    sameNormalize(normalize, normalizeUnmeasured) &&
    // Measured since, the target can be the number that stood in for it.
    normalize.sideUnmeasured === normalizeUnmeasured.sideUnmeasured &&
    track.status === 'done' &&
    !isStale(track) &&
    !(track.declick && isDeclickStale(track, track.declick))
  )
}

// Both dial halves judged by the track's own staged dial, for the callers that have no
// editor to ask: a batch, the keyboard shortcut, the palette. A track with no dial of its
// own is never stale this way, so another track's pick or a changed Settings default
// cannot send a finished file through the converter again.
export function isDialStale(track: TrackItem): boolean {
  return (
    (track.normalize !== undefined && isNormalizeStale(track, track.normalize)) ||
    (track.declick !== undefined && isDeclickStale(track, track.declick))
  )
}
