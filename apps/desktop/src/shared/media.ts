// Local audio is streamed to the renderer through a custom `surco://` scheme
// rather than read into memory: a privileged streaming protocol gives the
// <audio> element range requests (so seeking works) without buffering a 50 MB+
// file through IPC, and without relaxing webSecurity. The entire absolute path —
// Windows drive letters, backslashes, spaces and accents included — is packed
// into a single percent-encoded URL segment so the same string round-trips on
// macOS and Windows, where a naive `file://` + path concatenation would not.
export const MEDIA_SCHEME = 'surco'
const HOST = 'media'

// The whole absolute path — Windows drive letters, backslashes, spaces and
// accents included — is packed into a single percent-encoded URL segment so the
// same string round-trips on macOS and Windows, where a naive `file://` + path
// concatenation would not.
export function mediaUrl(path: string): string {
  return `${MEDIA_SCHEME}://${HOST}/${encodeURIComponent(path)}`
}

export function mediaPathFromUrl(url: string): string {
  return decodeURIComponent(new URL(url).pathname.replace(/^\//, ''))
}

// The retry after the element rejects a stream (a damaged file Chromium's demuxer
// aborts on but ffmpeg decodes past): same path, flagged so main serves a repaired
// transcode instead of the original bytes. A literal "?" in the path can't collide —
// mediaUrl percent-encodes it, so only this real query string reads as the flag.
const RECOVER = 'recover'

export function mediaRecoveryUrl(path: string): string {
  return `${mediaUrl(path)}?${RECOVER}=1`
}

// The plain reload after an element failed on a track that was sounding. At the same URL
// Chromium answered it from its cache of the old file's blocks (a FLAC rewritten under it),
// the very bytes that had just failed, so each reload is a URL never fetched before. Main
// reads only the path and the flags it knows, so the file is served exactly as at mediaUrl.
const RELOAD = 'reload'
let reloads = 0

export function mediaReloadUrl(path: string): string {
  reloads++
  return `${mediaUrl(path)}?${RELOAD}=${Date.now()}.${reloads}`
}

export function isRecoveryUrl(url: string): boolean {
  return new URL(url).searchParams.has(RECOVER)
}

// A deck's track decoded by ffmpeg to raw float PCM at the deck's audio context rate (see
// deckPcm.ts). Flagged like a recovery, so a literal "?pcm=" in the path stays the path's.
const PCM = 'pcm'

export function deckPcmUrl(path: string, sampleRate: number): string {
  return `${mediaUrl(path)}?${PCM}=${sampleRate}`
}

export function deckPcmRateOf(url: string): number | null {
  const rate = new URL(url).searchParams.get(PCM)
  return rate === null ? null : Number(rate)
}

const MIME: Record<string, string> = {
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  flac: 'audio/flac',
  aif: 'audio/aiff',
  aiff: 'audio/aiff',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
}

// A correct Content-Type matters: without it the <audio> element may refuse to
// decode (and seek) a stream it can't sniff.
export function mediaMimeType(path: string): string {
  const ext = path.split('.').pop()?.toLowerCase() ?? ''
  return MIME[ext] ?? 'application/octet-stream'
}

// Parses an HTTP Range header into clamped byte bounds, or null when it's absent
// or unsatisfiable (the caller then serves the whole file). Supports `bytes=N-`,
// `bytes=N-M` and the `bytes=-N` suffix form the media element uses to seek.
export function parseRange(
  header: string | null,
  size: number,
): { start: number; end: number } | null {
  if (!header) return null
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!m) return null
  const [, rawStart, rawEnd] = m
  let start: number
  let end: number
  if (rawStart === '') {
    if (rawEnd === '') return null
    start = Math.max(0, size - Number(rawEnd))
    end = size - 1
  } else {
    start = Number(rawStart)
    end = rawEnd === '' ? size - 1 : Math.min(Number(rawEnd), size - 1)
  }
  if (start > end || start >= size) return null
  return { start, end }
}
