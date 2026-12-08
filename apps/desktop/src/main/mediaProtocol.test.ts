import type { ReadStream } from 'node:fs'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => {
  const { mkdtempSync } = require('node:fs')
  const { tmpdir } = require('node:os')
  const { join } = require('node:path')
  const dir = mkdtempSync(join(tmpdir(), 'surco-media-protocol-userdata-'))
  return { app: { getPath: () => dir }, nativeImage: {} }
})

vi.mock('electron-log/main', () => ({ default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }))

import { app } from 'electron'
import log from 'electron-log/main'
import {
  deckPcmUrl,
  mediaPathFromUrl,
  mediaRecoveryUrl,
  mediaReloadUrl,
  mediaUrl,
} from '../shared/media'
import { type AiffLayout, parseAiffFile, virtualWavSize } from './aiffWav'
import { type MediaProtocolDeps, serveMedia } from './mediaProtocol'
import type { PlayableSource } from './playback'
import { traktorCoverUrl } from './traktorCoverCache'

const work = mkdtempSync(join(tmpdir(), 'surco-media-protocol-'))
const bytes = Buffer.from(Array.from({ length: 1000 }, (_, i) => i % 251))
const track = join(work, 'track.mp3')
writeFileSync(track, bytes)

const fakeDeps = (allowed: string[]) => {
  const tracked: { path: string; stream: ReadStream }[] = []
  const deps = {
    isAllowed: (path: string) => allowed.includes(path),
    traktorReadPath: () => join(work, 'traktor', 'collection.nml'),
    resolvePlayable: vi.fn(
      async (path: string): Promise<PlayableSource> => ({ kind: 'file', path }),
    ),
    resolveRecovered: vi.fn(
      async (path: string): Promise<PlayableSource> => ({ kind: 'file', path }),
    ),
    trackMediaStream: (path: string, stream: ReadStream) => {
      tracked.push({ path, stream })
    },
    mediaWriteSettled: vi.fn(async (_path: string) => {}),
    deckPcm: vi.fn(
      (_path: string, _sampleRate: number, _signal: AbortSignal) =>
        new Response(new Uint8Array([1, 2, 3, 4])).body as ReadableStream<Uint8Array>,
    ),
  } satisfies MediaProtocolDeps
  return { deps, tracked }
}

const get = (url: string, headers: Record<string, string> = {}) => new Request(url, { headers })

// A PCM source sends a playback's first request on to its versioned URL, and the element
// asks every later range there. This does the same: a range further in is asked at the URL
// the playback's opening request was sent on to.
async function served(req: Request, deps: MediaProtocolDeps): Promise<Response> {
  const res = await serveMedia(req, deps)
  const versioned = new URL(req.url).searchParams.has('v')
  const opening =
    res.status === 409 && !versioned ? await serveMedia(new Request(req.url), deps) : res
  if (opening.status !== 302) return res
  return serveMedia(
    new Request(opening.headers.get('Location') as string, { headers: req.headers }),
    deps,
  )
}

const body = async (res: Response) => Buffer.from(await res.arrayBuffer())

describe('serveMedia', () => {
  // surco:// streams any absolute path it is named. Without the allow-list an XSS'd renderer
  // could read ~/.ssh/id_rsa through an <audio> src; and the refusal has to come before
  // resolvePlayable, which would otherwise probe or transcode the stranger's file first.
  it('refuses a path the renderer was never handed, before probing it', async () => {
    const { deps } = fakeDeps([])

    const res = await served(get(mediaUrl(track)), deps)

    expect(res.status).toBe(403)
    expect(deps.resolvePlayable).not.toHaveBeenCalled()
    expect(deps.resolveRecovered).not.toHaveBeenCalled()
  })

  // The <audio> element only honours a seek when the answer is 206 with Content-Range, and
  // the bytes must be exactly that slice or playback resumes at the wrong spot.
  it('answers a Range request with 206 and exactly the requested slice', async () => {
    const { deps } = fakeDeps([track])

    const res = await served(get(mediaUrl(track), { range: 'bytes=100-299' }), deps)

    expect(res.status).toBe(206)
    expect(res.headers.get('Content-Range')).toBe('bytes 100-299/1000')
    expect(res.headers.get('Content-Length')).toBe('200')
    expect(res.headers.get('Accept-Ranges')).toBe('bytes')
    expect(res.headers.get('Content-Type')).toBe('audio/mpeg')
    expect(await body(res)).toEqual(bytes.subarray(100, 300))
  })

  // The mix decks route the element through Web Audio, which outputs silence for media of
  // another origin unless the answer allows it: the page is never on surco:// itself.
  it('lets the page read what it plays, ranged, whole and on the way to the signed URL', async () => {
    const { deps } = fakeDeps([track])

    const ranged = await served(get(mediaUrl(track), { range: 'bytes=0-9' }), deps)
    const whole = await served(get(mediaUrl(track)), deps)

    expect(ranged.headers.get('Access-Control-Allow-Origin')).toBe('*')
    expect(whole.headers.get('Access-Control-Allow-Origin')).toBe('*')
  })

  it('serves the suffix range the element uses to seek near the end', async () => {
    const { deps } = fakeDeps([track])

    const res = await served(get(mediaUrl(track), { range: 'bytes=-10' }), deps)

    expect(res.status).toBe(206)
    expect(res.headers.get('Content-Range')).toBe('bytes 990-999/1000')
    expect(await body(res)).toEqual(bytes.subarray(990))
  })

  // Without Accept-Ranges on the first answer the element never tries to seek at all.
  it('serves the whole file with 200 and advertises ranges when none is asked', async () => {
    const { deps } = fakeDeps([track])

    const res = await served(get(mediaUrl(track)), deps)

    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Length')).toBe('1000')
    expect(res.headers.get('Accept-Ranges')).toBe('bytes')
    expect(res.headers.get('Content-Range')).toBeNull()
    expect(await body(res)).toEqual(bytes)
  })

  // An empty file has no byte to start a read at: it answers with nothing, as it always
  // did, instead of a read stream the range check refuses.
  it('answers an empty file with an empty body and opens no stream', async () => {
    const empty = join(work, 'empty.mp3')
    writeFileSync(empty, Buffer.alloc(0))
    const { deps, tracked } = fakeDeps([empty])

    const res = await served(get(mediaUrl(empty)), deps)

    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Length')).toBe('0')
    expect((await body(res)).length).toBe(0)
    expect(tracked).toHaveLength(0)
  })

  // An AIFF is swapped for a transcoded WAV. Announcing the AIFF's MIME or size for the WAV's
  // bytes makes the element refuse or cut the stream short.
  it('takes MIME and size from the file actually served, not the one asked for', async () => {
    const aiff = join(work, 'song.aiff')
    writeFileSync(aiff, Buffer.alloc(50))
    const wav = join(work, 'song-playable.wav')
    const wavBytes = Buffer.alloc(300, 7)
    writeFileSync(wav, wavBytes)
    const { deps } = fakeDeps([aiff])
    deps.resolvePlayable.mockResolvedValue({ kind: 'file', path: wav })

    const res = await served(get(mediaUrl(aiff)), deps)

    expect(deps.resolvePlayable).toHaveBeenCalledWith(aiff)
    expect(res.headers.get('Content-Type')).toBe('audio/wav')
    expect(res.headers.get('Content-Length')).toBe('300')
    expect(await body(res)).toEqual(wavBytes)
  })

  // The retry after the element rejected a damaged file must get the repaired transcode;
  // handing it the original bytes again would fail the same way.
  it('serves the repaired transcode for a recovery URL', async () => {
    const repaired = join(work, 'track-repaired.wav')
    writeFileSync(repaired, Buffer.alloc(40, 3))
    const { deps } = fakeDeps([track])
    deps.resolveRecovered.mockResolvedValue({ kind: 'file', path: repaired })

    const res = await served(get(mediaRecoveryUrl(track)), deps)

    expect(deps.resolveRecovered).toHaveBeenCalledWith(track)
    expect(deps.resolvePlayable).not.toHaveBeenCalled()
    expect(res.headers.get('Content-Type')).toBe('audio/wav')
    expect(await body(res)).toEqual(Buffer.alloc(40, 3))
  })

  // The decks read their track decoded to PCM through the same scheme, so the allow-list has
  // to hold there too: otherwise ffmpeg would decode any file a page names.
  it('refuses to decode a path the renderer was never handed', async () => {
    const { deps } = fakeDeps([])

    const res = await serveMedia(get(deckPcmUrl(track, 48000)), deps)

    expect(res.status).toBe(403)
    expect(deps.deckPcm).not.toHaveBeenCalled()
  })

  // ffmpeg takes whatever rate it is handed: "abc" reached it as NaN, and a rate it cannot
  // make fails the decode with no word of why the deck stayed silent.
  it('refuses a deck decode at a rate that is not a whole positive number', async () => {
    const { deps } = fakeDeps([track])

    for (const rate of ['abc', '0', '-44100', '44100.5', '']) {
      const res = await serveMedia(get(`${mediaUrl(track)}?pcm=${rate}`), deps)
      expect(res.status, rate).toBe(400)
    }
    expect(deps.deckPcm).not.toHaveBeenCalled()
  })

  // A context runs at 384 kHz at most: a rate past it is no device's, and would have ffmpeg
  // write a track several times the memory any deck may hold.
  it('refuses a deck decode at a rate over the highest an audio context runs at', async () => {
    const { deps } = fakeDeps([track])

    const over = await serveMedia(get(`${mediaUrl(track)}?pcm=384001`), deps)
    expect(over.status).toBe(400)
    expect(deps.deckPcm).not.toHaveBeenCalled()
    const top = await serveMedia(get(`${mediaUrl(track)}?pcm=384000`), deps)
    expect(top.status).toBe(200)
  })

  // The deck engine fetches the decode whole, from a page on another origin, and reads it as
  // raw floats: no range, no signature, nothing the element's path needs.
  it('streams the deck decode of a granted path at the asked rate, readable by the page', async () => {
    const { deps } = fakeDeps([track])

    const res = await serveMedia(get(deckPcmUrl(track, 48000)), deps)

    expect(res.status).toBe(200)
    expect(deps.deckPcm).toHaveBeenCalledWith(track, 48000, expect.any(AbortSignal))
    expect(deps.resolvePlayable).not.toHaveBeenCalled()
    expect(res.headers.get('Content-Type')).toBe('application/octet-stream')
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*')
    expect([...(await body(res))]).toEqual([1, 2, 3, 4])
  })

  // A reload after an error carries a query only so Chromium cannot answer it from its cache:
  // main must serve it exactly as the plain URL, a signed source included.
  it('serves a reload URL exactly as the plain one', async () => {
    const wav = join(work, 'reloaded.wav')
    writeFileSync(wav, bytes)
    const { deps } = fakeDeps([track, wav])
    deps.resolvePlayable.mockImplementation(async (path) =>
      path === wav ? { kind: 'file', path, signature: 'fmt-a:44:1000' } : { kind: 'file', path },
    )

    for (const path of [track, wav]) {
      const plain = await served(get(mediaUrl(path), { range: 'bytes=100-299' }), deps)
      const reload = await served(get(mediaReloadUrl(path), { range: 'bytes=100-299' }), deps)
      expect(reload.status).toBe(plain.status)
      expect([...reload.headers]).toEqual([...plain.headers])
      expect(await body(reload)).toEqual(await body(plain))
    }
    expect(deps.resolveRecovered).not.toHaveBeenCalled()
  })

  // A save over the track cuts its stream and the element asks again at once: opening the file
  // (or the recovery's ffmpeg) in the middle of the save's rename attempts is what made Windows
  // refuse the save because of Surco itself. The request waits for the write first.
  it('opens nothing for a track being written until the write is over', async () => {
    const { deps, tracked } = fakeDeps([track])
    let over = () => {}
    deps.mediaWriteSettled.mockReturnValue(
      new Promise<void>((resolve) => {
        over = resolve
      }),
    )

    const plain = serveMedia(get(mediaUrl(track)), deps)
    const recovery = serveMedia(get(mediaRecoveryUrl(track)), deps)
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(deps.mediaWriteSettled).toHaveBeenCalledWith(track)
    expect(deps.resolvePlayable).not.toHaveBeenCalled()
    expect(deps.resolveRecovered).not.toHaveBeenCalled()
    expect(tracked).toEqual([])
    over()
    expect((await plain).status).toBe(200)
    expect((await recovery).status).toBe(200)
    await body(await plain)
    await body(await recovery)
  })

  // Saving over a track first closes every stream holding it (Windows refuses to rename an
  // open file), looked up by the path the renderer plays.
  it('registers each stream of the original file under the requested path', async () => {
    const { deps, tracked } = fakeDeps([track])

    await body(await served(get(mediaUrl(track)), deps))
    await body(await served(get(mediaUrl(track), { range: 'bytes=0-4' }), deps))

    expect(tracked.map((t) => t.path)).toEqual([track, track])
    expect(tracked.map((t) => t.stream.path)).toEqual([track, track])
  })

  // A stream of a temp (an AIFF transcode, an art-stripped FLAC, the recovery WAV) does not
  // hold the original, so a save over the original has no reason to cut it: the track would
  // go silent for nothing.
  it('does not register a stream that reads a temp instead of the original', async () => {
    const wav = join(work, 'other-playable.wav')
    writeFileSync(wav, Buffer.alloc(20))
    const aiff = join(work, 'other.aiff')
    writeFileSync(aiff, Buffer.alloc(20))
    const { deps, tracked } = fakeDeps([aiff])
    deps.resolvePlayable.mockResolvedValue({ kind: 'file', path: wav })
    deps.resolveRecovered.mockResolvedValue({ kind: 'file', path: wav })

    await body(await served(get(mediaUrl(aiff)), deps))
    await body(await served(get(mediaUrl(aiff), { range: 'bytes=0-4' }), deps))
    await body(await served(get(mediaRecoveryUrl(aiff)), deps))

    expect(tracked).toEqual([])
  })

  // Only PCM can turn into noise: a WAV, or an AIFF served as one, rewritten at the same path
  // while it plays can change what the element decodes, and the element keeps decoding with
  // the header it read first. Compressed formats decode their own frames, and a temp never
  // changes: those are served exactly as before, with no redirect and no extra request.
  // A track deleted or moved while it plays, or one ffmpeg cannot recover, must fail the
  // element's request cleanly so the player can come to rest. A thrown handler left the
  // element retrying with no error at all, silent with Pause on the button; and an error
  // with a body is fed to the decoder as audio. The refusal of a stranger's path is the same.
  describe('a request that cannot be served', () => {
    it('answers a file gone from disk with 404 and no bytes', async () => {
      const gone = join(work, 'gone.mp3')
      const { deps, tracked } = fakeDeps([gone])

      const res = await serveMedia(get(mediaUrl(gone), { range: 'bytes=100-' }), deps)

      expect(res.status).toBe(404)
      expect((await body(res)).length).toBe(0)
      expect(tracked).toEqual([])
    })

    it('answers a source that cannot be resolved with an error and no bytes', async () => {
      const { deps } = fakeDeps([track])
      deps.resolveRecovered.mockRejectedValue(new Error('ffmpeg exited 1'))

      const res = await serveMedia(get(mediaRecoveryUrl(track)), deps)

      expect(res.status).toBeGreaterThanOrEqual(500)
      expect((await body(res)).length).toBe(0)
    })

    // The element only learns that the request failed; why (ffmpeg's stderr on a recovery,
    // EBUSY, a header that would not parse) must reach the log or nobody can ever tell. A
    // track deleted or moved is no mystery and would only add noise.
    it('logs why a track could not be served, except a file that is simply gone', async () => {
      const { deps } = fakeDeps([track, join(work, 'gone-quietly.mp3')])
      deps.resolveRecovered.mockRejectedValue(new Error('ffmpeg exited 1: Invalid data found'))
      vi.mocked(log.warn).mockClear()

      await serveMedia(get(mediaUrl(join(work, 'gone-quietly.mp3'))), deps)
      expect(log.warn).not.toHaveBeenCalled()
      await serveMedia(get(mediaRecoveryUrl(track)), deps)
      expect(log.warn).toHaveBeenCalledTimes(1)
      expect(vi.mocked(log.warn).mock.calls[0].join(' ')).toContain(
        'ffmpeg exited 1: Invalid data found',
      )
      expect(vi.mocked(log.warn).mock.calls[0].join(' ')).toContain(track)
    })

    it('refuses a stranger path with no bytes', async () => {
      const { deps } = fakeDeps([])

      const res = await serveMedia(get(mediaUrl(track)), deps)

      expect(res.status).toBe(403)
      expect((await body(res)).length).toBe(0)
    })
  })

  describe('which sources are tied to what the element decodes', () => {
    const wavPath = join(work, 'signed.wav')
    writeFileSync(wavPath, Buffer.alloc(400, 1))
    const signed = (signature: string): PlayableSource => ({
      kind: 'file',
      path: wavPath,
      signature,
    })

    it.each([
      ['an MP3', track],
      ['a FLAC', join(work, 'plain.flac')],
      ['an M4A', join(work, 'plain.m4a')],
    ])('serves %s with no redirect and no version', async (_name, path) => {
      writeFileSync(path, bytes)
      const { deps } = fakeDeps([path])

      const res = await serveMedia(get(mediaUrl(path), { range: 'bytes=0-9' }), deps)

      expect(res.status).toBe(206)
      expect(res.headers.get('Location')).toBeNull()
    })

    // A temp never changes, but a rewrite of the original gets a new temp, whose header (a
    // LIST chunk, another bit depth) can differ: an element that read the old temp's header
    // and asked its ranges of the new one played 24-bit noise at full scale. A temp WAV's
    // playback is tied to that temp, so the new one refuses the old element.
    it('ties a playback of a temp WAV to that temp, so the temp of a rewrite refuses its ranges', async () => {
      const aiff = join(work, 'falls-back.aiff')
      writeFileSync(aiff, Buffer.alloc(20))
      const temp = join(work, 'falls-back-playable.wav')
      const rewritten = join(work, 'falls-back-playable-2.wav')
      writeFileSync(temp, Buffer.alloc(300, 7))
      writeFileSync(rewritten, Buffer.alloc(300, 9))
      const { deps, tracked } = fakeDeps([aiff])
      deps.resolvePlayable.mockResolvedValue({ kind: 'file', path: temp })
      deps.resolveRecovered.mockResolvedValue({ kind: 'file', path: temp })
      const first = await serveMedia(get(mediaUrl(aiff)), deps)
      const recovery = await serveMedia(get(mediaRecoveryUrl(aiff)), deps)
      expect(first.status).toBe(302)
      expect(recovery.status).toBe(302)
      const ranged = (res: Response) =>
        serveMedia(get(res.headers.get('Location') as string, { range: 'bytes=100-' }), deps)

      expect((await ranged(first)).status).toBe(206)
      deps.resolvePlayable.mockResolvedValue({ kind: 'file', path: rewritten })
      deps.resolveRecovered.mockResolvedValue({ kind: 'file', path: rewritten })
      const refused = await ranged(first)
      expect(refused.status).toBe(409)
      expect((await body(refused)).length).toBe(0)
      expect((await ranged(recovery)).status).toBe(409)
      expect(tracked).toEqual([])
    })

    // The art-stripped FLAC is a temp too, but compressed: it decodes its own frames, as an
    // MP3 does, and is served as before.
    it('serves a compressed temp with no redirect', async () => {
      const flac = join(work, 'badpic.flac')
      const stripped = join(work, 'badpic-stripped.flac')
      writeFileSync(stripped, bytes)
      const { deps } = fakeDeps([flac])
      deps.resolvePlayable.mockResolvedValue({ kind: 'file', path: stripped })

      expect((await serveMedia(get(mediaUrl(flac), { range: 'bytes=0-9' }), deps)).status).toBe(206)
    })

    // The source rewritten into one whose header cannot be read has no signature any more:
    // the element still decodes with the header it read first, so its ranges are refused.
    it('refuses a range asked under a signature the source no longer has', async () => {
      const { deps, tracked } = fakeDeps([wavPath])
      deps.resolvePlayable.mockResolvedValue(signed('fmt-a:44:400'))
      const first = await serveMedia(get(mediaUrl(wavPath)), deps)
      deps.resolvePlayable.mockResolvedValue({ kind: 'file', path: wavPath })

      const res = await serveMedia(
        get(first.headers.get('Location') as string, { range: 'bytes=100-' }),
        deps,
      )

      expect(res.status).toBe(409)
      expect((await body(res)).length).toBe(0)
      expect(tracked).toEqual([])
    })

    // Chromium opens every playback with `bytes=0-` (measured in the app for MP3, FLAC, M4A,
    // WAV and AIFF) and asks every later range at the URL it was sent on to. A range further
    // in with no signature comes from an element that started while the source had none: the
    // header it decodes with may not be the one the file has now.
    it('refuses a range from inside a signed source asked without its signature', async () => {
      const { deps, tracked } = fakeDeps([wavPath])
      deps.resolvePlayable.mockResolvedValue(signed('fmt-a:44:400'))

      const res = await serveMedia(get(mediaUrl(wavPath), { range: 'bytes=100-' }), deps)

      expect(res.status).toBe(409)
      expect((await body(res)).length).toBe(0)
      expect(tracked).toEqual([])
    })

    it.each([
      ['no range', {}],
      ['a range from the first byte', { range: 'bytes=0-' }],
      ['a bounded range from the first byte', { range: 'bytes=0-99' }],
    ])('sends a playback opening with %s on to the signed URL', async (_name, headers) => {
      const { deps } = fakeDeps([wavPath])
      deps.resolvePlayable.mockResolvedValue(signed('fmt-a:44:400'))

      const res = await serveMedia(get(mediaUrl(wavPath), headers), deps)

      expect(res.status).toBe(302)
      // A cross-origin element follows the redirect only when it is allowed too.
      expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*')
    })

    it('sends the first request for a WAV on to the URL of what it decodes', async () => {
      const { deps } = fakeDeps([wavPath])
      deps.resolvePlayable.mockResolvedValue(signed('fmt-a:44:400'))

      const res = await serveMedia(get(mediaUrl(wavPath)), deps)

      expect(res.status).toBe(302)
      expect(new URL(res.headers.get('Location') as string).searchParams.get('v')).toBe(
        'fmt-a:44:400',
      )
      expect(mediaPathFromUrl(res.headers.get('Location') as string)).toBe(wavPath)
    })

    // A tag write that left the samples in place: same signature, so the element plays on.
    it('serves a WAV whose signature is still the one the playback started on', async () => {
      const { deps } = fakeDeps([wavPath])
      deps.resolvePlayable.mockResolvedValue(signed('fmt-a:44:400'))
      const first = await serveMedia(get(mediaUrl(wavPath)), deps)

      const res = await serveMedia(
        get(first.headers.get('Location') as string, { range: 'bytes=100-' }),
        deps,
      )

      expect(res.status).toBe(206)
    })

    // A chunk before the samples grew: the element's offsets into the old file now land
    // elsewhere in the new one, so even unchanged samples must be refused.
    it('refuses a range of a WAV whose samples moved, with no bytes and no stream', async () => {
      const { deps, tracked } = fakeDeps([wavPath])
      deps.resolvePlayable.mockResolvedValue(signed('fmt-a:44:400'))
      const first = await serveMedia(get(mediaUrl(wavPath)), deps)
      deps.resolvePlayable.mockResolvedValue(signed('fmt-a:80:400'))

      const res = await serveMedia(
        get(first.headers.get('Location') as string, { range: 'bytes=100-' }),
        deps,
      )

      expect(res.status).toBe(409)
      expect((await body(res)).length).toBe(0)
      expect(tracked).toEqual([])
    })
  })

  describe('an AIFF served as a WAV on the fly', () => {
    const frames = 3001
    const aiff = join(work, 'onthefly.aiff')
    const samples = Buffer.from(Array.from({ length: frames * 4 }, (_, i) => (i * 37) % 256))
    const comm = Buffer.alloc(26)
    comm.write('COMM', 0, 'latin1')
    comm.writeUInt32BE(18, 4)
    comm.writeUInt16BE(2, 8)
    comm.writeUInt32BE(frames, 10)
    comm.writeUInt16BE(16, 14)
    Buffer.from([0x40, 0x0e, 0xac, 0x44, 0, 0, 0, 0, 0, 0]).copy(comm, 16)
    const ssnd = Buffer.alloc(16)
    ssnd.write('SSND', 0, 'latin1')
    ssnd.writeUInt32BE(8 + samples.length, 4)
    const head = Buffer.alloc(12)
    head.write('FORM', 0, 'latin1')
    head.writeUInt32BE(4 + comm.length + ssnd.length + samples.length, 4)
    head.write('AIFF', 8, 'latin1')
    writeFileSync(aiff, Buffer.concat([head, comm, ssnd, samples]))

    const littleEndian = Buffer.from(samples).swap16()

    async function onTheFly() {
      const layout = (await parseAiffFile(aiff)) as AiffLayout
      const { deps, tracked } = fakeDeps([aiff])
      deps.resolvePlayable.mockResolvedValue({ kind: 'aiffAsWav', path: aiff, layout })
      return { deps, tracked, size: virtualWavSize(layout) }
    }

    // A tag write moves the AIFF's samples (a bigger ID3 chunk before SSND) but the WAV served
    // from them is the same, byte for byte: the playback goes on as if nothing happened.
    it('keeps serving a playback whose AIFF only had its tags rewritten', async () => {
      const { deps } = await onTheFly()
      const first = await serveMedia(get(mediaUrl(aiff)), deps)
      const layout = (await parseAiffFile(aiff)) as AiffLayout
      const before = await body(
        await serveMedia(
          get(first.headers.get('Location') as string, { range: 'bytes=100-' }),
          deps,
        ),
      )
      const moved = join(work, 'onthefly-moved.aiff')
      const id3 = Buffer.alloc(408)
      id3.write('ID3 ', 0, 'latin1')
      id3.writeUInt32BE(400, 4)
      const bytes = readFileSync(aiff)
      const form = Buffer.concat([bytes.subarray(0, 12), id3, bytes.subarray(12)])
      form.writeUInt32BE(form.length - 8, 4)
      writeFileSync(moved, form)
      const shifted = (await parseAiffFile(moved)) as AiffLayout
      expect(shifted.dataOffset).toBe(layout.dataOffset + 408)
      deps.resolvePlayable.mockResolvedValue({ kind: 'aiffAsWav', path: moved, layout: shifted })

      const res = await serveMedia(
        get(first.headers.get('Location') as string, { range: 'bytes=100-' }),
        deps,
      )

      expect(res.status).toBe(206)
      expect(await body(res)).toEqual(before)
    })

    it('refuses a playback whose AIFF now decodes to another format', async () => {
      const { deps } = await onTheFly()
      const first = await serveMedia(get(mediaUrl(aiff)), deps)
      const layout = (await parseAiffFile(aiff)) as AiffLayout
      deps.resolvePlayable.mockResolvedValue({
        kind: 'aiffAsWav',
        path: aiff,
        layout: { ...layout, bits: 24 },
      })

      const res = await serveMedia(
        get(first.headers.get('Location') as string, { range: 'bytes=100-' }),
        deps,
      )

      expect(res.status).toBe(409)
    })

    // The element sizes the track, and computes its duration, from Content-Length: it must
    // describe the WAV it is given, not the AIFF on disk.
    it('serves the whole virtual WAV, sized and typed as a WAV', async () => {
      const { deps, size } = await onTheFly()

      const res = await served(get(mediaUrl(aiff)), deps)
      const wav = await body(res)

      expect(res.status).toBe(200)
      expect(res.headers.get('Content-Type')).toBe('audio/wav')
      expect(res.headers.get('Content-Length')).toBe(String(size))
      expect(res.headers.get('Accept-Ranges')).toBe('bytes')
      expect(wav.length).toBe(size)
      expect(wav.toString('latin1', 0, 4)).toBe('RIFF')
      expect(wav.subarray(44)).toEqual(littleEndian)
    })

    // Each seek is a range of the WAV; the answer has to announce and carry exactly that
    // range of it, whether it covers the header, starts mid-sample or ends at the last byte.
    it('answers ranges of the virtual WAV with 206 and exactly those bytes', async () => {
      const { deps, size } = await onTheFly()
      const whole = await body(await served(get(mediaUrl(aiff)), deps))

      for (const [header, start, end] of [
        ['bytes=0-99', 0, 99],
        ['bytes=43-46', 43, 46],
        ['bytes=1001-1001', 1001, 1001],
        ['bytes=5000-', 5000, size - 1],
        ['bytes=-3', size - 3, size - 1],
      ] as const) {
        const res = await served(get(mediaUrl(aiff), { range: header }), deps)
        expect(res.status).toBe(206)
        expect(res.headers.get('Content-Range')).toBe(`bytes ${start}-${end}/${size}`)
        expect(res.headers.get('Content-Length')).toBe(String(end - start + 1))
        expect(res.headers.get('Content-Type')).toBe('audio/wav')
        expect(await body(res), header).toEqual(whole.subarray(start, end + 1))
      }
    })

    // A range past the end is answered as for any other file: the whole WAV with 200.
    it('answers an unsatisfiable range as it does for a plain file', async () => {
      const { deps, size } = await onTheFly()

      const res = await served(get(mediaUrl(aiff), { range: `bytes=${size + 10}-` }), deps)

      expect(res.status).toBe(200)
      expect(res.headers.get('Content-Length')).toBe(String(size))
      expect((await body(res)).length).toBe(size)
    })

    // Saving over the track (an in-place export) first closes every stream holding the AIFF:
    // Windows refuses to rename a file still open. The registered stream must be the one with
    // the AIFF's descriptor, under the path the renderer plays, and abandoning the response
    // (the player seeks elsewhere) must close it.
    it('registers the stream that holds the AIFF and closes it when the body is cancelled', async () => {
      const { deps, tracked } = await onTheFly()

      const res = await served(get(mediaUrl(aiff), { range: 'bytes=100-' }), deps)

      expect(tracked).toHaveLength(1)
      expect(tracked[0].path).toBe(aiff)
      expect(tracked[0].stream.path).toBe(aiff)
      const closed = new Promise<void>((resolve) => tracked[0].stream.on('close', () => resolve()))
      await res.body?.cancel()
      await closed
      expect(tracked[0].stream.destroyed).toBe(true)
    })
  })

  describe('Traktor covers', () => {
    const coverDir = join(work, 'traktor', 'Coverart', '012')
    const png = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.from('pixels'),
    ])

    beforeEach(() => {
      mkdirSync(coverDir, { recursive: true })
      writeFileSync(join(coverDir, 'ABCDEF000'), png)
    })

    // A Traktor row paints its cover from Traktor's own cache. The id comes from the user's
    // collection, so it is served without the media allow-list, only from that cache.
    it('serves the cached thumbnail as a PNG without consulting the allow-list', async () => {
      const { deps } = fakeDeps([])

      const res = await served(get(traktorCoverUrl('012/ABCDEF')), deps)

      expect(res.status).toBe(200)
      expect(res.headers.get('Content-Type')).toBe('image/png')
      expect(await body(res)).toEqual(png)
    })

    it('answers 404 for an id the cache does not hold', async () => {
      const { deps } = fakeDeps([])

      const res = await served(get(traktorCoverUrl('012/MISSING')), deps)

      expect(res.status).toBe(404)
    })
  })

  describe('embedded cover thumbnails', () => {
    const id = `${'a'.repeat(40)}.jpg`
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0x01, 0x02])

    // Thumbnails live in the app's own store, so they skip the allow-list and are served as
    // JPEG for the list to draw.
    it('serves a stored thumbnail as JPEG', async () => {
      const store = join(app.getPath('userData'), 'cover-thumbs')
      mkdirSync(store, { recursive: true })
      writeFileSync(join(store, id), jpeg)
      const { deps } = fakeDeps([])

      const res = await served(get(`surco://cover/${id}`), deps)

      expect(res.status).toBe(200)
      expect(res.headers.get('Content-Type')).toBe('image/jpeg')
      expect(await body(res)).toEqual(jpeg)
    })

    // A pruned thumbnail must read as missing, not crash the handler; the next metadata read
    // stores it again.
    it('answers 404 when the thumbnail cannot be read', async () => {
      const { deps } = fakeDeps([])

      const res = await served(get(`surco://cover/${'b'.repeat(40)}.jpg`), deps)

      expect(res.status).toBe(404)
    })
  })
})
