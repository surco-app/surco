import type { TrackProperties } from '../../../shared/types'
import { formatFixed, formatUpTo } from './numberFormat'
import { formatKHz } from './quality'

// The source container, read off the input PATH's last extension and uppercased (FLAC,
// MP3, WAV…). The path is the only reliable place: the parsed file name has already
// dropped its extension and carries a track-number dot ("20. Title"), so splitting THAT
// on '.' returned the title as the "extension". The regex anchors to the final segment
// and rejects dots inside it, so a dotted title can't masquerade as a format. Empty when
// the path has no extension. Mirrors triage.sourceFormat's rule so the two never disagree.
export function fileExtension(inputPath: string): string {
  return /\.([^./\\]+)$/.exec(inputPath)?.[1]?.toUpperCase() ?? ''
}

// Human-readable file size from a byte count, in the Finder-style steps (whole KB
// up to a megabyte, then one-decimal MB / two-decimal GB) shown in the Properties
// panel, with the decimal mark of the app language. Returns an empty string for an
// unreadable size so a failed stat leaves the row blank instead of printing "NaN B".
export function formatFileSize(bytes: number, language: string): string {
  if (!Number.isFinite(bytes) || bytes < 0) return ''
  if (bytes < 1024) return `${bytes} B`
  const kb = bytes / 1024
  if (kb < 1024) return `${Math.round(kb)} KB`
  const mb = kb / 1024
  if (mb < 1024) return `${formatFixed(mb, 1, language)} MB`
  return `${formatFixed(mb / 1024, 2, language)} GB`
}

// A glanceable digest of the rip's shape (format · kHz · bits · channel mode); each
// part drops out when the probe could not read it, so a lossy file just shows fewer
// fields rather than blanks. The format is the path's extension, the name the verdict
// uses, not ffprobe's container family (which calls an ALAC .m4a "MOV").
export function audioSummaryParts(
  p: TrackProperties,
  inputPath: string,
  tr: (key: string, params?: Record<string, unknown>) => string,
  language: string,
): string[] {
  return [
    fileExtension(inputPath),
    p.sampleRateHz ? formatKHz(p.sampleRateHz, language) : '',
    p.bitDepth !== null ? tr('editor.propBitDepthValue', { bits: p.bitDepth }) : '',
    p.channels
      ? tr(`editor.channelMode${p.channels <= 1 ? 'Mono' : p.channels === 2 ? 'Stereo' : 'Multi'}`)
      : '',
  ].filter(Boolean)
}

// The library copy's format as one glance, so the user can weigh replacing it: a lossy file
// by its bitrate ("MP3 · 320 kbps · 44,1 kHz"), a lossless one by its resolution ("AIFF · 24
// bits · 96 kHz"). The codec names an .m4a, whose extension cannot tell AAC from ALAC;
// everything else goes by the extension, the name the rest of the app uses.
export function libraryCopyFormat(
  p: TrackProperties,
  path: string,
  tr: (key: string, params?: Record<string, unknown>) => string,
  language: string,
): string {
  const name = p.codec === 'aac' || p.codec === 'alac' ? p.codec.toUpperCase() : fileExtension(path)
  const lossless = /^(pcm_|flac$|alac$)/.test(p.codec)
  return [
    name,
    lossless && p.bitDepth !== null ? tr('editor.propBitDepthValue', { bits: p.bitDepth }) : '',
    !lossless && p.bitrateKbps !== null
      ? tr('editor.propBitrateValue', { kbps: p.bitrateKbps })
      : '',
    p.sampleRateHz ? `${formatUpTo(p.sampleRateHz / 1000, 1, language)} kHz` : '',
  ]
    .filter(Boolean)
    .join(' · ')
}
