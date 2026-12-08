import type { ReadStream } from 'node:fs'
import { createReadStream } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { Readable } from 'node:stream'
import log from 'electron-log/main'
import {
  deckPcmRateOf,
  isRecoveryUrl,
  mediaMimeType,
  mediaPathFromUrl,
  parseRange,
} from '../shared/media'
import { type AiffLayout, virtualWavSize, wavRangeStream } from './aiffWav'
import { coverThumbPathOf } from './coverThumbs'
import type { PlayableSource } from './playback'
import { traktorCoverFile, traktorCoverIdOf, traktorCoverPng } from './traktorCoverCache'

export interface MediaProtocolDeps {
  isAllowed: (path: string) => boolean
  traktorReadPath: () => string
  resolvePlayable: (path: string) => Promise<PlayableSource>
  resolveRecovered: (path: string) => Promise<PlayableSource>
  trackMediaStream: (requestedPath: string, stream: ReadStream) => void
  mediaWriteSettled: (path: string) => Promise<void>
  deckPcm: (path: string, sampleRate: number, signal: AbortSignal) => ReadableStream<Uint8Array>
}

const SIGNATURE_PARAM = 'v'
// The highest rate Chromium makes an audio context at.
const MAX_PCM_RATE = 384_000

// Serve the local audio file ourselves with real HTTP range support: the
// <audio> element seeks by re-requesting a byte range, and it only honours the
// jump when the server answers 206 with Content-Range. Streaming the exact
// slice (rather than net.fetch'ing the whole file:// URL, which ignores Range)
// is what makes scrubbing work.
export async function serveMedia(req: Request, deps: MediaProtocolDeps): Promise<Response> {
  // Embedded cover thumbnails (see coverThumbs.ts): content-named files in the app's own
  // store, so no media allow-list applies; coverThumbPathOf admits nothing else.
  // A Traktor row's cover, drawn from the thumbnail Traktor keeps in its own cache (see
  // traktorCoverFile): an id resolves inside that cache or not at all.
  const traktorCover = traktorCoverIdOf(req.url)
  if (traktorCover !== null) {
    const file = traktorCoverFile(deps.traktorReadPath(), traktorCover)
    const png = file && traktorCoverPng(file)
    return png
      ? new Response(new Uint8Array(png), { headers: { 'Content-Type': 'image/png' } })
      : new Response('Not found', { status: 404 })
  }
  const thumb = coverThumbPathOf(req.url)
  if (thumb) {
    try {
      return new Response(await readFile(thumb), { headers: { 'Content-Type': 'image/jpeg' } })
    } catch {
      return new Response('Not found', { status: 404 })
    }
  }
  // Refuse any path the app never handed to the renderer, before resolvePlayable
  // can even probe or transcode it — this is what keeps surco:// from being an
  // arbitrary-file-read primitive.
  const requested = mediaPathFromUrl(req.url)
  // Every refusal of a track has no body: Chromium feeds an error response's body to the
  // decoder as media.
  if (!deps.isAllowed(requested)) return new Response(null, { status: 403 })
  // ffmpeg takes any rate it is handed, NaN included, and then fails with nothing to show why;
  // and one past the 384 kHz a context runs at most is no device's.
  const pcmRate = deckPcmRateOf(req.url)
  if (pcmRate !== null && !(Number.isInteger(pcmRate) && pcmRate > 0 && pcmRate <= MAX_PCM_RATE))
    return new Response(null, { status: 400 })
  // A track deleted or moved while it plays, or a recovery ffmpeg cannot make, is answered
  // as a failed request. A thrown handler left the element retrying without ever raising an
  // error, silent with Pause on the button, so the player could never come to rest.
  try {
    // A save landing over the track (see mediaWrites.ts) is waited for before anything opens
    // the file, the recovery's ffmpeg included.
    await deps.mediaWriteSettled(requested)
    // A deck fetches its whole track as raw floats to hold in memory: no range to seek by and
    // no element to keep on one header, so none of serveTrack's care applies.
    if (pcmRate !== null)
      return new Response(deps.deckPcm(requested, pcmRate, req.signal), {
        headers: { 'Content-Type': 'application/octet-stream', ...READABLE },
      })
    return await serveTrack(req, requested, deps)
  } catch (e) {
    // The element only learns that the request failed. Why (ffmpeg's stderr on a recovery,
    // EBUSY, a header that would not parse) is kept in the log; a file simply gone is not.
    const gone = (e as NodeJS.ErrnoException | null)?.code === 'ENOENT'
    if (!gone) log.warn(`media: serving ${requested} failed`, String(e))
    return new Response(null, { status: gone ? 404 : 500 })
  }
}

async function serveTrack(
  req: Request,
  requested: string,
  deps: MediaProtocolDeps,
): Promise<Response> {
  // AIFF can't be decoded by the <audio> element, so resolvePlayable swaps it
  // for a WAV: one computed on the fly from the AIFF's own bytes, or a transcode
  // (every other format streams untouched). The recovery flag is the renderer
  // retrying a stream the element rejected — a damaged file re-encoded whole to a
  // WAV it can take. The size, MIME and ranges below all describe what we
  // actually serve, never the file asked for.
  const source = isRecoveryUrl(req.url)
    ? await deps.resolveRecovered(requested)
    : await deps.resolvePlayable(requested)
  // Only PCM can turn into noise. A WAV, or an AIFF served as one, rewritten at the same path
  // while it plays can change what the element decodes, and the element keeps decoding every
  // later range with the header it read first: new samples under an old header are
  // full-scale noise. Such a playback is tied to the signature of what it decodes: its first
  // request is sent on to a URL carrying it, which the element keeps for every range after,
  // and a range asked under another signature is refused, so the element errors instead.
  // A tag write that leaves the decoded format and the samples' place alone keeps the
  // signature and goes unheard. A temp WAV (a transcode, the recovery) never changes, but a
  // rewrite of the original gets a new one whose header can differ, so it is signed by its own
  // path. Compressed formats carry none and are served as they always were. A range asked
  // under a signature the source no longer has (another one, or none) is refused, and so is a
  // range from inside a signed source asked with none: Chromium opens every playback from byte
  // 0 and asks every later range at the URL it was sent on to, so such a range comes from an
  // element that started while the source had no signature. The refusal has no body: Chromium
  // feeds an error response's body to the decoder as media.
  const signature =
    source.kind === 'aiffAsWav'
      ? aiffSignature(source.layout)
      : (source.signature ?? tempWavSignature(source.path, requested))
  const url = new URL(req.url)
  const asked = url.searchParams.get(SIGNATURE_PARAM)
  if (asked !== null && asked !== signature) return new Response(null, { status: 409 })
  if (signature !== undefined && asked === null) {
    if (!opensPlayback(req.headers.get('range'))) return new Response(null, { status: 409 })
    url.searchParams.set(SIGNATURE_PARAM, signature)
    return new Response(null, { status: 302, headers: { Location: url.toString(), ...READABLE } })
  }
  const { size, type, open } =
    source.kind === 'aiffAsWav'
      ? aiffAsWav(source.path, source.layout)
      : await plainFile(source.path)
  const range = parseRange(req.headers.get('range'), size)
  const { start, end } = range ?? { start: 0, end: size - 1 }
  // An empty file has no byte range to read, and a read stream refuses end = -1.
  const { file, body } = size === 0 ? { file: null, body: Readable.from([]) } : open(start, end)
  // Registered for release only when the stream holds the original file itself (served
  // as it is, or an AIFF served as a WAV from its own bytes): that descriptor is what blocks
  // a save over the original on Windows. A temp's stream (transcode, art-stripped re-mux,
  // recovery WAV) never blocks it, and cutting it would only silence the track.
  if (file && source.path === requested) deps.trackMediaStream(requested, file)
  const web = Readable.toWeb(body) as ReadableStream
  if (range) {
    return new Response(web, {
      status: 206,
      headers: {
        'Content-Type': type,
        'Content-Length': String(end - start + 1),
        'Content-Range': `bytes ${start}-${end}/${size}`,
        'Accept-Ranges': 'bytes',
        ...READABLE,
      },
    })
  }
  return new Response(web, {
    status: 200,
    headers: {
      'Content-Type': type,
      'Content-Length': String(size),
      'Accept-Ranges': 'bytes',
      ...READABLE,
    },
  })
}

// The page is never on surco:// itself, and Web Audio, which the mix decks play through,
// outputs silence for media of another origin unless the answer allows it. What can be
// read is still only what the allow-list hands out.
const READABLE = { 'Access-Control-Allow-Origin': '*' }

interface Served {
  size: number
  type: string
  open: (start: number, end: number) => { file: ReadStream | null; body: Readable }
}

async function plainFile(path: string): Promise<Served> {
  const { size } = await stat(path)
  return {
    size,
    type: mediaMimeType(path),
    open: (start, end) => {
      const file = createReadStream(path, { start, end })
      return { file, body: file }
    },
  }
}

function tempWavSignature(served: string, requested: string): string | undefined {
  return served !== requested && mediaMimeType(served) === 'audio/wav' ? served : undefined
}

function opensPlayback(range: string | null): boolean {
  return range === null || /^bytes=0-/.test(range.trim())
}

// The virtual WAV's header and the place of its samples follow from these alone, whatever
// chunks the AIFF has and wherever its samples sit in it.
function aiffSignature({ channels, sampleRate, bits, frames }: AiffLayout): string {
  return `${channels}:${sampleRate}:${bits}:${frames}`
}

function aiffAsWav(path: string, layout: AiffLayout): Served {
  return {
    size: virtualWavSize(layout),
    type: 'audio/wav',
    open: (start, end) =>
      wavRangeStream(layout, start, end, (s, e) => createReadStream(path, { start: s, end: e })),
  }
}
