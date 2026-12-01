import type { ReadStream } from 'node:fs'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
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

import { app } from 'electron'
import { mediaRecoveryUrl, mediaUrl } from '../shared/media'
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
    version: vi.fn(async (_path: string) => 'v1'),
  } satisfies MediaProtocolDeps
  return { deps, tracked }
}

// A playback's requests carry the version of the file it started on (see serveMedia).
const at = (url: string, version: string): string => {
  const u = new URL(url)
  u.searchParams.set('v', version)
  return u.toString()
}

const get = (url: string, headers: Record<string, string> = {}, version: string | null = 'v1') =>
  new Request(url.startsWith('surco://media/') && version !== null ? at(url, version) : url, {
    headers,
  })

const body = async (res: Response) => Buffer.from(await res.arrayBuffer())

describe('serveMedia', () => {
  // surco:// streams any absolute path it is named. Without the allow-list an XSS'd renderer
  // could read ~/.ssh/id_rsa through an <audio> src; and the refusal has to come before
  // resolvePlayable, which would otherwise probe or transcode the stranger's file first.
  it('refuses a path the renderer was never handed, before probing it', async () => {
    const { deps } = fakeDeps([])

    const res = await serveMedia(get(mediaUrl(track)), deps)

    expect(res.status).toBe(403)
    expect(deps.resolvePlayable).not.toHaveBeenCalled()
    expect(deps.resolveRecovered).not.toHaveBeenCalled()
  })

  // The <audio> element only honours a seek when the answer is 206 with Content-Range, and
  // the bytes must be exactly that slice or playback resumes at the wrong spot.
  it('answers a Range request with 206 and exactly the requested slice', async () => {
    const { deps } = fakeDeps([track])

    const res = await serveMedia(get(mediaUrl(track), { range: 'bytes=100-299' }), deps)

    expect(res.status).toBe(206)
    expect(res.headers.get('Content-Range')).toBe('bytes 100-299/1000')
    expect(res.headers.get('Content-Length')).toBe('200')
    expect(res.headers.get('Accept-Ranges')).toBe('bytes')
    expect(res.headers.get('Content-Type')).toBe('audio/mpeg')
    expect(await body(res)).toEqual(bytes.subarray(100, 300))
  })

  it('serves the suffix range the element uses to seek near the end', async () => {
    const { deps } = fakeDeps([track])

    const res = await serveMedia(get(mediaUrl(track), { range: 'bytes=-10' }), deps)

    expect(res.status).toBe(206)
    expect(res.headers.get('Content-Range')).toBe('bytes 990-999/1000')
    expect(await body(res)).toEqual(bytes.subarray(990))
  })

  // Without Accept-Ranges on the first answer the element never tries to seek at all.
  it('serves the whole file with 200 and advertises ranges when none is asked', async () => {
    const { deps } = fakeDeps([track])

    const res = await serveMedia(get(mediaUrl(track)), deps)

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

    const res = await serveMedia(get(mediaUrl(empty)), deps)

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

    const res = await serveMedia(get(mediaUrl(aiff)), deps)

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

    const res = await serveMedia(get(mediaRecoveryUrl(track)), deps)

    expect(deps.resolveRecovered).toHaveBeenCalledWith(track)
    expect(deps.resolvePlayable).not.toHaveBeenCalled()
    expect(res.headers.get('Content-Type')).toBe('audio/wav')
    expect(await body(res)).toEqual(Buffer.alloc(40, 3))
  })

  // Saving over a track first closes every stream holding it (Windows refuses to rename an
  // open file), looked up by the path the renderer plays.
  it('registers each stream of the original file under the requested path', async () => {
    const { deps, tracked } = fakeDeps([track])

    await body(await serveMedia(get(mediaUrl(track)), deps))
    await body(await serveMedia(get(mediaUrl(track), { range: 'bytes=0-4' }), deps))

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

    await body(await serveMedia(get(mediaUrl(aiff)), deps))
    await body(await serveMedia(get(mediaUrl(aiff), { range: 'bytes=0-4' }), deps))
    await body(await serveMedia(get(mediaRecoveryUrl(aiff)), deps))

    expect(tracked).toEqual([])
  })

  // A track rewritten at the same path while it sounds (an in-place Update, a tag or cue
  // save) can change its format: an element that started on the old file decodes with the
  // old header. Every playback is tied to the version it began on: the first request is sent
  // on to the current version's URL, and a request for a version that is gone is refused, so
  // the element errors instead of decoding new bytes with an old header (full-scale noise).
  describe('a file that changes while it plays', () => {
    it('sends the first request of a playback on to the URL of the current version', async () => {
      const { deps } = fakeDeps([track])

      const res = await serveMedia(get(mediaUrl(track), {}, null), deps)

      expect(res.status).toBe(302)
      expect(res.headers.get('Location')).toBe(at(mediaUrl(track), 'v1'))
    })

    it('keeps the recovery flag when it sends a recovery request on', async () => {
      const { deps } = fakeDeps([track])

      const res = await serveMedia(get(mediaRecoveryUrl(track), {}, null), deps)

      expect(res.headers.get('Location')).toBe(at(mediaRecoveryUrl(track), 'v1'))
    })

    it('refuses a range of a version that is gone, with no bytes and no stream', async () => {
      const { deps, tracked } = fakeDeps([track])
      deps.version.mockResolvedValue('v2')

      const res = await serveMedia(get(mediaUrl(track), { range: 'bytes=100-' }), deps)

      expect(res.status).toBeGreaterThanOrEqual(400)
      expect((await body(res)).length).toBe(0)
      expect(tracked).toEqual([])
      expect(deps.resolvePlayable).not.toHaveBeenCalled()
    })

    it('serves the version the playback started on', async () => {
      const { deps } = fakeDeps([track])

      const res = await serveMedia(get(mediaUrl(track), { range: 'bytes=100-299' }), deps)

      expect(res.status).toBe(206)
      expect(deps.version).toHaveBeenCalledWith(track)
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

    // The element sizes the track, and computes its duration, from Content-Length: it must
    // describe the WAV it is given, not the AIFF on disk.
    it('serves the whole virtual WAV, sized and typed as a WAV', async () => {
      const { deps, size } = await onTheFly()

      const res = await serveMedia(get(mediaUrl(aiff)), deps)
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
      const whole = await body(await serveMedia(get(mediaUrl(aiff)), deps))

      for (const [header, start, end] of [
        ['bytes=0-99', 0, 99],
        ['bytes=43-46', 43, 46],
        ['bytes=1001-1001', 1001, 1001],
        ['bytes=5000-', 5000, size - 1],
        ['bytes=-3', size - 3, size - 1],
      ] as const) {
        const res = await serveMedia(get(mediaUrl(aiff), { range: header }), deps)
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

      const res = await serveMedia(get(mediaUrl(aiff), { range: `bytes=${size + 10}-` }), deps)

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

      const res = await serveMedia(get(mediaUrl(aiff), { range: 'bytes=100-' }), deps)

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

      const res = await serveMedia(get(traktorCoverUrl('012/ABCDEF')), deps)

      expect(res.status).toBe(200)
      expect(res.headers.get('Content-Type')).toBe('image/png')
      expect(await body(res)).toEqual(png)
    })

    it('answers 404 for an id the cache does not hold', async () => {
      const { deps } = fakeDeps([])

      const res = await serveMedia(get(traktorCoverUrl('012/MISSING')), deps)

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

      const res = await serveMedia(get(`surco://cover/${id}`), deps)

      expect(res.status).toBe(200)
      expect(res.headers.get('Content-Type')).toBe('image/jpeg')
      expect(await body(res)).toEqual(jpeg)
    })

    // A pruned thumbnail must read as missing, not crash the handler; the next metadata read
    // stores it again.
    it('answers 404 when the thumbnail cannot be read', async () => {
      const { deps } = fakeDeps([])

      const res = await serveMedia(get(`surco://cover/${'b'.repeat(40)}.jpg`), deps)

      expect(res.status).toBe(404)
    })
  })
})
