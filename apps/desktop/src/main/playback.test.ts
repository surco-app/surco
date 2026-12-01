import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { isPackaged: false } }))
vi.mock('./settings', () => ({ getSettings: () => ({ traktorNmlPath: '' }) }))

import { type AiffLayout, parseAiffFile } from './aiffWav'
import {
  cleanupPlaybackTemps,
  PLAYBACK_TEMPS_KEPT,
  recordPlaybackTempsIn,
  resolvePlayable,
  resolveRecovered,
} from './playback'

const file = (path: string) => ({ kind: 'file', path })

const layout: AiffLayout = {
  channels: 2,
  sampleRate: 44100,
  bits: 16,
  frames: 1000,
  dataOffset: 54,
  swap: true,
}

function deps(over: Record<string, unknown> = {}) {
  let n = 0
  return {
    version: vi.fn(async () => '1'),
    aiffLayout: vi.fn(async (): Promise<AiffLayout | null> => null),
    wavSignature: vi.fn(async (): Promise<string | null> => null),
    transcode: vi.fn(async () => {}),
    stripPicture: vi.fn(async () => {}),
    hasUnreadablePicture: vi.fn(async () => false),
    tempPath: vi.fn((ext: string) => `/tmp/play-${n++}.${ext}`),
    remove: vi.fn(),
    ...over,
  }
}

describe('resolvePlayable', () => {
  it('streams a non-AIFF source untouched, since the player already decodes WAV/FLAC/MP3', async () => {
    const d = deps()
    expect(await resolvePlayable('/song.flac', d)).toEqual(file('/song.flac'))
    expect(await resolvePlayable('/song.wav', d)).toEqual(file('/song.wav'))
    expect(await resolvePlayable('/song.mp3', d)).toEqual(file('/song.mp3'))
    // no transcode for a format the <audio> element can already play
    expect(d.transcode).not.toHaveBeenCalled()
  })

  // A WAV rewritten under a playing element (a tag save) is only a problem when what the
  // element decodes changed: its format or where its samples sit. The signature says that,
  // read from the header once per version of the file, not per range.
  it('gives a WAV the signature of its decoded format, read once per version of the file', async () => {
    const version = vi.fn(async () => '1:100')
    const wavSignature = vi.fn(async () => 'fmt:44:4000')
    const d = deps({ version, wavSignature })
    expect(await resolvePlayable('/sig.wav', d)).toEqual({
      kind: 'file',
      path: '/sig.wav',
      signature: 'fmt:44:4000',
    })
    await resolvePlayable('/sig.wav', d)
    expect(wavSignature).toHaveBeenCalledTimes(1)
    version.mockResolvedValue('2:100')
    await resolvePlayable('/sig.wav', d)
    expect(wavSignature).toHaveBeenCalledTimes(2)
  })

  // Compressed formats decode by themselves and never turn into noise: they are served as
  // before this branch, with no stat and no header read.
  it('serves MP3 and M4A untouched, with no stat and no header read', async () => {
    const d = deps()
    expect(await resolvePlayable('/plain.mp3', d)).toEqual(file('/plain.mp3'))
    expect(await resolvePlayable('/plain.m4a', d)).toEqual(file('/plain.m4a'))
    expect(d.version).not.toHaveBeenCalled()
    expect(d.wavSignature).not.toHaveBeenCalled()
  })

  // Each test uses a distinct source path because the module-level cache (which
  // is the point — it lives across requests) would otherwise leak between tests.

  // Transcoding the whole AIFF before the first byte meant reading ~100 MB from a NAS while
  // the DJ pressed Play and heard nothing. An AIFF the byte swap can serve plays from its
  // header, with no ffmpeg run and no temp WAV.
  it('serves an uncompressed AIFF as a WAV on the fly, without transcoding it', async () => {
    const d = deps({ aiffLayout: vi.fn(async () => layout) })
    expect(await resolvePlayable('/on-the-fly.aiff', d)).toEqual({
      kind: 'aiffAsWav',
      path: '/on-the-fly.aiff',
      layout,
    })
    expect(d.transcode).not.toHaveBeenCalled()
    expect(d.tempPath).not.toHaveBeenCalled()
  })

  // Every seek is a new request, and the header sits on the NAS: it is read once per version
  // of the file, and again only when the file changes underneath.
  it('reads the AIFF header once per version of the file', async () => {
    const version = vi.fn(async () => '1:100')
    const aiffLayout = vi.fn(async () => layout)
    const d = deps({ version, aiffLayout })
    await resolvePlayable('/header-once.aiff', d)
    await resolvePlayable('/header-once.aiff', d)
    expect(aiffLayout).toHaveBeenCalledTimes(1)
    version.mockResolvedValue('1:200')
    await resolvePlayable('/header-once.aiff', d)
    expect(aiffLayout).toHaveBeenCalledTimes(2)
  })

  // Wrong audio is worse than a wait: a float AIFF-C is not raw integer PCM, so it still
  // goes through ffmpeg.
  it('still transcodes an AIFF the byte swap cannot serve', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'surco-playback-'))
    const fl32 = join(dir, 'float.aiff')
    const comm = Buffer.alloc(30)
    comm.write('COMM', 0, 'latin1')
    comm.writeUInt32BE(22, 4)
    comm.writeUInt16BE(2, 8)
    comm.writeUInt32BE(1, 10)
    comm.writeUInt16BE(32, 14)
    Buffer.from([0x40, 0x0e, 0xac, 0x44, 0, 0, 0, 0, 0, 0]).copy(comm, 16)
    comm.write('fl32', 26, 'latin1')
    const ssnd = Buffer.alloc(24)
    ssnd.write('SSND', 0, 'latin1')
    ssnd.writeUInt32BE(16, 4)
    const head = Buffer.alloc(12)
    head.write('FORM', 0, 'latin1')
    head.writeUInt32BE(4 + comm.length + ssnd.length, 4)
    head.write('AIFC', 8, 'latin1')
    writeFileSync(fl32, Buffer.concat([head, comm, ssnd]))
    const d = deps({ aiffLayout: parseAiffFile })
    expect(await resolvePlayable(fl32, d)).toEqual(file('/tmp/play-0.wav'))
    expect(d.transcode).toHaveBeenCalledWith(fl32, '/tmp/play-0.wav')
  })

  it('transcodes an AIFF source to a temp WAV when it cannot be served on the fly, because Chromium has no AIFF decoder', async () => {
    const d = deps()
    const out = await resolvePlayable('/transcode.aiff', d)
    expect(out).toEqual(file('/tmp/play-0.wav'))
    expect(d.transcode).toHaveBeenCalledWith('/transcode.aiff', '/tmp/play-0.wav')
  })

  it('accepts the .aif alias case-insensitively', async () => {
    const d = deps()
    expect(await resolvePlayable('/alias.AIF', d)).toEqual(file('/tmp/play-0.wav'))
    expect(d.transcode).toHaveBeenCalledTimes(1)
  })

  it('transcodes once and reuses it across the many range requests one playback fires', async () => {
    // The <audio> element re-requests byte ranges to seek; without a cache each
    // request would spawn a fresh ffmpeg transcode of the whole file.
    const d = deps()
    const a = await resolvePlayable('/reuse.aiff', d)
    const b = await resolvePlayable('/reuse.aiff', d)
    expect(a).toBe(b)
    expect(d.transcode).toHaveBeenCalledTimes(1)
  })

  it('re-transcodes when the source changes, so an in-place tag edit is not served stale', async () => {
    const version = vi.fn(async () => '1')
    const d = deps({ version })
    await resolvePlayable('/edited.aiff', d)
    version.mockResolvedValue('2')
    await resolvePlayable('/edited.aiff', d)
    expect(d.transcode).toHaveBeenCalledTimes(2)
  })

  it('does not cache a failed transcode, so a transient ffmpeg error can be retried', async () => {
    const transcode = vi
      .fn()
      .mockRejectedValueOnce(new Error('ffmpeg died'))
      .mockResolvedValueOnce(undefined)
    const d = deps({ transcode })
    await expect(resolvePlayable('/retry.aiff', d)).rejects.toThrow('ffmpeg died')
    await expect(resolvePlayable('/retry.aiff', d)).resolves.toEqual(file('/tmp/play-1.wav'))
    expect(transcode).toHaveBeenCalledTimes(2)
  })

  it('serves a FLAC with a malformed embedded picture as an art-stripped temp copy, since Chromium refuses to open the original', async () => {
    const d = deps({ hasUnreadablePicture: vi.fn(async () => true) })
    const out = await resolvePlayable('/badpic.flac', d)
    expect(out).toEqual(file('/tmp/play-0.flac'))
    expect(d.stripPicture).toHaveBeenCalledWith('/badpic.flac', '/tmp/play-0.flac')
  })

  it('streams a FLAC whose embedded art is fine untouched, so the common case spawns no ffmpeg', async () => {
    const d = deps()
    expect(await resolvePlayable('/goodpic.flac', d)).toEqual(file('/goodpic.flac'))
    expect(d.stripPicture).not.toHaveBeenCalled()
  })

  it('strips once and reuses it across the range requests one playback fires, re-probing the art at most once', async () => {
    const d = deps({ hasUnreadablePicture: vi.fn(async () => true) })
    const a = await resolvePlayable('/reuse-pic.flac', d)
    const b = await resolvePlayable('/reuse-pic.flac', d)
    expect(a).toBe(b)
    expect(d.stripPicture).toHaveBeenCalledTimes(1)
    expect(d.hasUnreadablePicture).toHaveBeenCalledTimes(1)
  })

  it('does not cache a failed strip, so a transient ffmpeg error can be retried', async () => {
    const stripPicture = vi
      .fn()
      .mockRejectedValueOnce(new Error('ffmpeg died'))
      .mockResolvedValueOnce(undefined)
    const d = deps({ hasUnreadablePicture: vi.fn(async () => true), stripPicture })
    await expect(resolvePlayable('/retry-pic.flac', d)).rejects.toThrow('ffmpeg died')
    await expect(resolvePlayable('/retry-pic.flac', d)).resolves.toEqual(file('/tmp/play-1.flac'))
    expect(stripPicture).toHaveBeenCalledTimes(2)
  })
})

describe('resolveRecovered', () => {
  // A shared rip with mid-stream corruption plays everywhere except the <audio>
  // element: Chromium's demuxer aborts on the first frame it can't timestamp,
  // while ffmpeg decodes past the damage. The recovery path re-encodes the whole
  // file to a WAV the element can take, traded for the retry click only.
  it('re-encodes the damaged source to a temp WAV the element can decode', async () => {
    const d = deps()
    const out = await resolveRecovered('/damaged.flac', d)
    expect(out).toEqual(file('/tmp/play-0.wav'))
    expect(d.transcode).toHaveBeenCalledWith('/damaged.flac', '/tmp/play-0.wav')
  })

  it('re-encodes once and reuses it across the range requests one playback fires', async () => {
    const d = deps()
    const a = await resolveRecovered('/reuse-recover.flac', d)
    const b = await resolveRecovered('/reuse-recover.flac', d)
    expect(a).toBe(b)
    expect(d.transcode).toHaveBeenCalledTimes(1)
  })

  it('keeps its cache apart from the plain resolve, which must keep serving the original', async () => {
    const d = deps()
    expect(await resolvePlayable('/mixed.flac', d)).toEqual(file('/mixed.flac'))
    expect(await resolveRecovered('/mixed.flac', d)).toEqual(file('/tmp/play-0.wav'))
    expect(await resolvePlayable('/mixed.flac', d)).toEqual(file('/mixed.flac'))
  })

  it('does not cache a failed re-encode, so a transient ffmpeg error can be retried', async () => {
    const transcode = vi
      .fn()
      .mockRejectedValueOnce(new Error('ffmpeg died'))
      .mockResolvedValueOnce(undefined)
    const d = deps({ transcode })
    await expect(resolveRecovered('/retry-recover.flac', d)).rejects.toThrow('ffmpeg died')
    await expect(resolveRecovered('/retry-recover.flac', d)).resolves.toEqual(
      file('/tmp/play-1.wav'),
    )
    expect(transcode).toHaveBeenCalledTimes(2)
  })
})

describe('cleanupPlaybackTemps', () => {
  // The temp transcodes must outlive each playback (the cache re-serves them across
  // range requests and replays), so nothing deletes them mid-session; without this
  // quit-time sweep every previewed AIFF would leave a multi-MB WAV in the tmpdir.
  it('removes every temp the session created and only those', async () => {
    cleanupPlaybackTemps(vi.fn()) // drain temps recorded by the tests above
    const d = deps({ hasUnreadablePicture: vi.fn(async () => true) })
    await resolvePlayable('/sweep.aiff', d)
    await resolvePlayable('/sweep.flac', d)
    await resolvePlayable('/sweep.mp3', d)
    const remove = vi.fn()
    cleanupPlaybackTemps(remove)
    expect(remove.mock.calls.map((c) => c[0]).sort()).toEqual([
      '/tmp/play-0.wav',
      '/tmp/play-1.flac',
    ])
  })

  it('forgets what it removed, so a second sweep deletes nothing', async () => {
    cleanupPlaybackTemps(vi.fn())
    const d = deps()
    await resolvePlayable('/sweep-twice.aiff', d)
    cleanupPlaybackTemps(vi.fn())
    const again = vi.fn()
    cleanupPlaybackTemps(again)
    expect(again).not.toHaveBeenCalled()
  })

  // ffmpeg -y creates the output before it finishes, so a failed transcode can leave
  // a partial file behind — it must be swept like a successful one.
  it('sweeps the partial output of a failed transcode too', async () => {
    cleanupPlaybackTemps(vi.fn())
    const d = deps({ transcode: vi.fn().mockRejectedValue(new Error('ffmpeg died')) })
    await expect(resolvePlayable('/sweep-fail.aiff', d)).rejects.toThrow('ffmpeg died')
    const remove = vi.fn()
    cleanupPlaybackTemps(remove)
    expect(remove).toHaveBeenCalledWith('/tmp/play-0.wav')
  })
})

describe('playback temps during a session', () => {
  // Auditioning a crate plays one AIFF after another, and each becomes a full-size WAV in
  // the temp folder (~75 MB for seven minutes). Kept until quit, a long listening session
  // filled the disk with transcodes of tracks nobody was playing any more.
  it('deletes the transcodes of tracks not played recently', async () => {
    cleanupPlaybackTemps(vi.fn())
    const remove = vi.fn()
    const d = deps({ remove })
    for (let i = 0; i < PLAYBACK_TEMPS_KEPT + 1; i++) await resolvePlayable(`/crate-${i}.aiff`, d)

    expect(remove).toHaveBeenCalledTimes(1)
    expect(remove).toHaveBeenCalledWith('/tmp/play-0.wav')
  })

  // A tag or cue save rewrites a track that plays from a transcode, and the next request
  // transcodes the new version. Nothing serves the old one again (a request for it is
  // refused), so it goes then, not at quit: rewriting the playing track over a long session
  // left a full-size WAV per save in the temp folder, outside the count kept above.
  it('deletes the transcode of a version the source no longer has', async () => {
    cleanupPlaybackTemps(vi.fn())
    const remove = vi.fn()
    const version = vi.fn(async () => '1')
    const d = deps({ remove, version })
    await resolvePlayable('/saved.aiff', d)
    version.mockResolvedValue('2')
    await resolvePlayable('/saved.aiff', d)
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(remove).toHaveBeenCalledTimes(1)
    expect(remove).toHaveBeenCalledWith('/tmp/play-0.wav')
  })

  // An AIFF served on the fly has no temp file: forgetting its header must delete nothing,
  // least of all the user's own track.
  it('deletes nothing when it forgets an AIFF served on the fly', async () => {
    cleanupPlaybackTemps(vi.fn())
    const remove = vi.fn()
    const d = deps({ remove, aiffLayout: vi.fn(async () => layout) })
    for (let i = 0; i < PLAYBACK_TEMPS_KEPT + 1; i++) await resolvePlayable(`/fly-${i}.aiff`, d)
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(remove).not.toHaveBeenCalled()
  })

  // What counts is when a track was last played, not first: the one in the player is asked
  // for again on every seek, and must never be the one whose file gets deleted.
  it('keeps the transcode of a track still being played', async () => {
    cleanupPlaybackTemps(vi.fn())
    const remove = vi.fn()
    const d = deps({ remove })
    await resolvePlayable('/playing.aiff', d)
    for (let i = 0; i < PLAYBACK_TEMPS_KEPT; i++) {
      await resolvePlayable(`/other-${i}.aiff`, d)
      await resolvePlayable('/playing.aiff', d)
    }

    expect(remove).toHaveBeenCalledTimes(1)
    expect(remove).not.toHaveBeenCalledWith('/tmp/play-0.wav')
  })
})

describe('playback temps left by a crash', () => {
  // A crash or force-quit skips the quit sweep. macOS purges its temp folder after a few
  // days, Windows never does, so every WAV of an interrupted session stayed in %TEMP% for
  // good. Listed in the tmp manifest, the next launch deletes them.
  function manifest() {
    const listed = new Set<string>()
    const m = {
      track: vi.fn((p: string) => void listed.add(p)),
      untrack: vi.fn((p: string) => void listed.delete(p)),
    }
    recordPlaybackTempsIn(m)
    return { m, listed }
  }

  it('lists a transcode before ffmpeg writes it, so a crash mid-transcode is covered', async () => {
    cleanupPlaybackTemps(vi.fn())
    const { listed } = manifest()
    let seen: string[] = []
    const d = deps({
      transcode: vi.fn(async () => {
        seen = [...listed]
      }),
    })
    await resolvePlayable('/crash.aiff', d)
    expect(seen).toEqual(['/tmp/play-0.wav'])
  })

  it('takes a transcode off the list once it is deleted during the session', async () => {
    cleanupPlaybackTemps(vi.fn())
    const { listed } = manifest()
    const d = deps()
    for (let i = 0; i < PLAYBACK_TEMPS_KEPT + 1; i++) await resolvePlayable(`/list-${i}.aiff`, d)
    await vi.waitFor(() => expect(listed.has('/tmp/play-0.wav')).toBe(false))
    expect(listed.size).toBe(PLAYBACK_TEMPS_KEPT)
  })

  it('empties the list at quit, keeping only what could not be deleted', async () => {
    cleanupPlaybackTemps(vi.fn())
    const { listed } = manifest()
    const d = deps()
    await resolvePlayable('/quit-a.aiff', d)
    await resolvePlayable('/quit-b.aiff', d)
    cleanupPlaybackTemps((p) => {
      if (p === '/tmp/play-1.wav') throw new Error('EBUSY')
    })
    expect([...listed]).toEqual(['/tmp/play-1.wav'])
  })
})
