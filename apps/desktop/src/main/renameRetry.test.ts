import { createReadStream, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { trackMediaStream } from './mediaStreams'
import { mediaWriteSettled } from './mediaWrites'
import {
  FILE_IN_USE_MARKER,
  isFileInUseError,
  removeTemp,
  renameWithRetry,
  rescuePath,
} from './renameRetry'

const inUse = (code: string): NodeJS.ErrnoException =>
  Object.assign(new Error(`${code}: operation not permitted, rename`), { code })

const realPlatform = process.platform
const onPlatform = (value: NodeJS.Platform) =>
  Object.defineProperty(process, 'platform', { value, configurable: true })

// The retry is a Windows remedy, so the tests below run as Windows unless they say otherwise.
beforeEach(() => onPlatform('win32'))
afterEach(() => onPlatform(realPlatform))

describe('isFileInUseError', () => {
  // The three codes Windows raises when another process holds the destination open.
  // Anything else is a real failure (missing dir, read-only volume) that retrying
  // would only delay.
  it('recognises the codes a held file raises', () => {
    expect(isFileInUseError(inUse('EPERM'))).toBe(true)
    expect(isFileInUseError(inUse('EBUSY'))).toBe(true)
    expect(isFileInUseError(inUse('EACCES'))).toBe(true)
  })

  // On macOS and Linux a rename over an open file just works, so EPERM and EACCES mean
  // something no wait will change: a locked (uchg) file, a read-only share, a folder the
  // user may not write to. Retrying cost ~3 s per track and then blamed "another program".
  it('reads EPERM and EACCES as a held file only on Windows', () => {
    onPlatform('darwin')
    expect(isFileInUseError(inUse('EPERM'))).toBe(false)
    expect(isFileInUseError(inUse('EACCES'))).toBe(false)
    expect(isFileInUseError(inUse('EBUSY'))).toBe(true)
  })

  it('rejects failures that retrying cannot fix', () => {
    expect(isFileInUseError(inUse('ENOENT'))).toBe(false)
    expect(isFileInUseError(inUse('ENOSPC'))).toBe(false)
    expect(isFileInUseError(new Error('no code at all'))).toBe(false)
  })
})

describe('renameWithRetry', () => {
  // The player and the cue editor stream a track straight from its own file (an AIFF is
  // served as a WAV on the fly), and Windows refuses a rename over a file Surco itself
  // holds open: "file in use" after ~3 s of retries. There, every write that lands over a
  // track closes Surco's own streams of it first, before each attempt, here where no
  // caller can forget it.
  it('closes the media streams serving the destination before every attempt on Windows', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'surco-rename-release-'))
    const track = join(dir, 'track.aiff')
    const other = join(dir, 'other.aiff')
    writeFileSync(track, Buffer.alloc(4096))
    writeFileSync(other, Buffer.alloc(4096))
    const held = createReadStream(track, { highWaterMark: 16 })
    const untouched = createReadStream(other, { highWaterMark: 16 })
    trackMediaStream(track, held)
    trackMediaStream(other, untouched)
    const reopened: ReturnType<typeof createReadStream>[] = []
    const openAtAttempt: boolean[] = []
    const rename = vi.fn(async () => {
      openAtAttempt.push(held.closed === false || reopened.some((s) => !s.closed))
      if (openAtAttempt.length === 1) {
        const again = createReadStream(track, { highWaterMark: 16 })
        trackMediaStream(track, again)
        reopened.push(again)
        throw inUse('EPERM')
      }
    })

    await renameWithRetry('/tmp/x', track, { rename, sleep: async () => {}, platform: 'win32' })

    expect(openAtAttempt).toEqual([false, false])
    expect(untouched.destroyed).toBe(false)
    untouched.destroy()
  })

  // macOS renames over an open file, and the sounding track keeps playing from the old
  // inode until the player moves to the new one: cutting its stream there would only
  // silence an audition mid-track.
  it('leaves the media streams of the destination open elsewhere', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'surco-rename-keep-'))
    const track = join(dir, 'track.aiff')
    writeFileSync(track, Buffer.alloc(4096))
    const held = createReadStream(track, { highWaterMark: 16 })
    trackMediaStream(track, held)
    await new Promise((resolve) => held.once('open', resolve))
    const rename = vi.fn(async () => {
      expect(held.destroyed).toBe(false)
    })

    await renameWithRetry('/tmp/x', track, { rename, sleep: async () => {}, platform: 'darwin' })

    expect(rename).toHaveBeenCalledTimes(1)
    expect(held.destroyed).toBe(false)
    await new Promise((resolve) => held.destroy().once('close', resolve))
  })

  // Off Windows a rename can still be refused while the file is open (a network volume whose
  // server will not rename over an open file), and since the player streams AIFFs from the
  // original, Surco's own stream can be what holds it. The stream is closed only once the
  // rename has failed for it, never before, so a rename that works never silences the track.
  it('closes the media streams of the destination after a first refusal elsewhere', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'surco-rename-heal-'))
    const track = join(dir, 'track.aiff')
    writeFileSync(track, Buffer.alloc(4096))
    const held = createReadStream(track, { highWaterMark: 16 })
    trackMediaStream(track, held)
    await new Promise((resolve) => held.once('open', resolve))
    const openAtAttempt: boolean[] = []
    const rename = vi.fn(async () => {
      openAtAttempt.push(!held.closed)
      if (openAtAttempt.length === 1) throw inUse('EBUSY')
    })

    await renameWithRetry('/tmp/x', track, { rename, sleep: async () => {}, platform: 'darwin' })

    expect(openAtAttempt).toEqual([true, false])
  })

  // On Windows the stream is cut before each attempt, and the player reloads the moment it is
  // cut: it reopened the file between two attempts, a second cut sent it to the recovery
  // transcode, whose ffmpeg holds the file where no release reaches, and the save failed as
  // "in use" because of Surco itself. From the first release until the rename lands, a media
  // request for the path waits instead of opening it.
  describe('while a write lands over a track', () => {
    const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

    async function waitsDuring(platform: NodeJS.Platform, to: string, refusals: number) {
      const events: string[] = []
      const waits: Promise<void>[] = []
      let attempt = 0
      const rename = vi.fn(async () => {
        const n = ++attempt
        events.push(`rename ${n}`)
        const wait = mediaWriteSettled(to).then(() => {
          events.push(`served after rename ${n}`)
        })
        waits.push(wait)
        await tick()
        events.push(`rename ${n} ends`)
        if (n <= refusals) throw inUse('EBUSY')
      })
      await renameWithRetry('/tmp/x', to, { rename, sleep: tick, platform })
      await Promise.all(waits)
      return events
    }

    it('holds media requests for the destination until the rename lands on Windows', async () => {
      expect(await waitsDuring('win32', '/m/held-win.aiff', 1)).toEqual([
        'rename 1',
        'rename 1 ends',
        'rename 2',
        'rename 2 ends',
        'served after rename 1',
        'served after rename 2',
      ])
    })

    it('holds them until the rename gives up, then lets them through', async () => {
      const to = '/m/never-free.aiff'
      const rename = vi.fn(async () => {
        throw inUse('EPERM')
      })
      await expect(
        renameWithRetry('/tmp/x', to, { rename, sleep: async () => {}, platform: 'win32' }),
      ).rejects.toThrow(FILE_IN_USE_MARKER)

      const wait = mediaWriteSettled(to)
      expect(await Promise.race([wait.then(() => true), tick().then(() => false)])).toBe(true)
    })

    // Elsewhere the stream is cut only once a rename has been refused, and only from then on
    // is there anything to protect.
    it('leaves media requests alone elsewhere while the rename works', async () => {
      expect(await waitsDuring('darwin', '/m/free-mac.aiff', 0)).toEqual([
        'rename 1',
        'served after rename 1',
        'rename 1 ends',
      ])
    })

    it('holds them elsewhere from the first refusal until the rename lands', async () => {
      expect(await waitsDuring('darwin', '/m/held-mac.aiff', 1)).toEqual([
        'rename 1',
        'served after rename 1',
        'rename 1 ends',
        'rename 2',
        'rename 2 ends',
        'served after rename 2',
      ])
    })
  })

  // The bug this exists for: a Windows antivirus (or indexer, or player) holds the
  // destination open for a few hundred ms right after it is written. The rename hit
  // that window, threw EPERM, and convertAudio's catch deleted the finished temp —
  // losing a conversion whose audio, tags and cues were all already correct.
  it('survives a destination held open for the first attempts', async () => {
    const rename = vi
      .fn()
      .mockRejectedValueOnce(inUse('EPERM'))
      .mockRejectedValueOnce(inUse('EPERM'))
      .mockResolvedValueOnce(undefined)
    await renameWithRetry('/tmp/a.tmp', '/out/a.flac', { rename, sleep: async () => {} })
    expect(rename).toHaveBeenCalledTimes(3)
  })

  // A held file that never frees still has to fail, or a conversion would hang
  // forever waiting on a lock nobody is going to drop. The marker rides in the
  // message because Electron's IPC drops every other property of a rejection —
  // without it the renderer could only show the raw EPERM text.
  it('gives up after the last attempt and marks the failure as file-in-use', async () => {
    const rename = vi.fn().mockRejectedValue(inUse('EPERM'))
    const sleep = vi.fn().mockResolvedValue(undefined)
    await expect(renameWithRetry('/tmp/a.tmp', '/out/a.flac', { rename, sleep })).rejects.toThrow(
      FILE_IN_USE_MARKER,
    )
    expect(rename).toHaveBeenCalledTimes(6)
    // Backoff, not a busy loop: a scan needs time to finish, and hammering the
    // destination six times in a row would just fail six times in a row. Every step
    // in BACKOFF_MS is actually waited — the last one used to be skipped, halving the
    // window the comment advertises (1.5s instead of ~3.1s) exactly where it matters:
    // a Windows antivirus holding the destination through a big file.
    expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([100, 200, 400, 800, 1600])
  })

  // Pinned as a total, not just a shape: the window is the actual promise here — long
  // enough to outlast a scan, short enough that a bulk conversion doesn't look stuck on
  // one track. A step added or dropped changes that promise and should say so here.
  it('waits the documented ~3.1s across all attempts', async () => {
    const rename = vi.fn().mockRejectedValue(inUse('EPERM'))
    const sleep = vi.fn().mockResolvedValue(undefined)
    await expect(renameWithRetry('/tmp/a.tmp', '/out/a.flac', { rename, sleep })).rejects.toThrow()
    const total = sleep.mock.calls.reduce((sum, [ms]) => sum + (ms as number), 0)
    expect(total).toBe(3100)
  })

  // The conversion is finished by the time the rename runs — audio, tags and cues are
  // all in the temp — so giving up must not throw that work away. convertAudio's catch
  // deletes the temp, which is right for a truncated ffmpeg output and catastrophic
  // here: the user loses a whole conversion because its cheapest step was blocked.
  // Landing it beside the intended output is what turns a lost job into a file to move.
  it('rescues the finished file when the destination never frees', async () => {
    const rename = vi.fn().mockRejectedValue(inUse('EPERM'))
    await expect(
      renameWithRetry('/tmp/a.tmp', '/music/Song.flac', {
        rename,
        sleep: async () => {},
        rescue: () => '/music/Song~.flac',
      }),
    ).rejects.toThrow(FILE_IN_USE_MARKER)
    // The last call is the rescue: same temp, now aimed at the sibling name.
    expect(rename).toHaveBeenLastCalledWith('/tmp/a.tmp', '/music/Song~.flac')
  })

  // The rescue is a best effort on a volume that is already refusing writes. If it
  // fails too, the caller must still get the original file-in-use error rather than
  // whatever the rescue attempt threw — that error is what picks the translated message.
  it('still reports the original failure when the rescue cannot land either', async () => {
    // The rescue fails for an unrelated reason (read-only volume). Surfacing THAT error
    // would show the user a disk-space message for a file-in-use problem, and the
    // renderer picks its translated string off this very message.
    const rename = vi.fn().mockImplementation(async (_from: string, to: string) => {
      if (to === '/music/Song~.flac') throw inUse('EROFS')
      throw inUse('EPERM')
    })
    await expect(
      renameWithRetry('/tmp/a.tmp', '/music/Song.flac', {
        rename,
        sleep: async () => {},
        rescue: () => '/music/Song~.flac',
      }),
    ).rejects.toThrow(FILE_IN_USE_MARKER)
  })

  // Whether the rescue landed decides what the caller may do with the temp, and the
  // caller (convertAudio) deletes it on failure. Reporting a rescue that never happened
  // makes that delete throw away a finished conversion — the exact loss the rescue was
  // added to prevent — so the outcome has to be told, not assumed.
  it('reports that the work was rescued when the sibling rename lands', async () => {
    const rename = vi.fn().mockImplementation(async (_from: string, to: string) => {
      if (to === '/music/Song.flac') throw inUse('EPERM')
    })
    const err = await renameWithRetry('/tmp/a.tmp', '/music/Song.flac', {
      rename,
      sleep: async () => {},
      rescue: () => '/music/Song~.flac',
    }).catch((e: unknown) => e)
    expect((err as { rescuedTo?: string }).rescuedTo).toBe('/music/Song~.flac')
  })

  // A volume that refuses the destination often refuses the sibling too (read-only
  // remount, quota, the scanner holding the whole directory). The temp is then still
  // where it was, and saying otherwise would license the caller to delete it.
  it('does not claim a rescue when the sibling rename fails too', async () => {
    const rename = vi.fn().mockRejectedValue(inUse('EPERM'))
    const err = await renameWithRetry('/tmp/a.tmp', '/music/Song.flac', {
      rename,
      sleep: async () => {},
      rescue: () => '/music/Song~.flac',
    }).catch((e: unknown) => e)
    expect((err as { rescuedTo?: string }).rescuedTo).toBeUndefined()
  })

  // Without a rescue path the behaviour is unchanged, so the Traktor and Engine
  // library writers — whose temps are disposable rewrites, not user work — keep
  // failing cleanly instead of littering the collection folder.
  it('does not rescue when the caller asks for none', async () => {
    const rename = vi.fn().mockRejectedValue(inUse('EPERM'))
    await expect(
      renameWithRetry('/tmp/a.tmp', '/music/Song.flac', { rename, sleep: async () => {} }),
    ).rejects.toThrow(FILE_IN_USE_MARKER)
    expect(rename).toHaveBeenCalledTimes(6)
    expect(rename.mock.calls.every(([, to]) => to === '/music/Song.flac')).toBe(true)
  })

  // Retrying a missing directory or a full disk only delays the error the caller
  // has to show anyway.
  it('fails immediately on an error retrying cannot fix', async () => {
    const rename = vi.fn().mockRejectedValue(inUse('ENOSPC'))
    await expect(
      renameWithRetry('/tmp/a.tmp', '/out/a.flac', { rename, sleep: async () => {} }),
    ).rejects.toMatchObject({ code: 'ENOSPC' })
    expect(rename).toHaveBeenCalledTimes(1)
  })

  // Only a genuinely held file gets the marker: tagging a full disk with it would
  // tell the user to close a program that has nothing to do with the failure.
  it('leaves an unrelated failure unmarked', async () => {
    const rename = vi.fn().mockRejectedValue(inUse('ENOSPC'))
    await expect(
      renameWithRetry('/tmp/a.tmp', '/out/a.flac', { rename, sleep: async () => {} }),
    ).rejects.not.toThrow(FILE_IN_USE_MARKER)
  })

  it('fails at once on a locked file outside Windows, without blaming another program', async () => {
    onPlatform('darwin')
    const rename = vi.fn().mockRejectedValue(inUse('EPERM'))
    const sleep = vi.fn().mockResolvedValue(undefined)
    const err = await renameWithRetry('/tmp/a.tmp', '/out/a.flac', { rename, sleep }).catch(
      (e: unknown) => e as Error,
    )
    expect(rename).toHaveBeenCalledTimes(1)
    expect(sleep).not.toHaveBeenCalled()
    expect((err as Error).message).not.toContain(FILE_IN_USE_MARKER)
  })

  it('does not sleep when the first attempt succeeds', async () => {
    const rename = vi.fn().mockResolvedValue(undefined)
    const sleep = vi.fn().mockResolvedValue(undefined)
    await renameWithRetry('/tmp/a.tmp', '/out/a.flac', { rename, sleep })
    expect(rename).toHaveBeenCalledTimes(1)
    expect(sleep).not.toHaveBeenCalled()
  })

  // Field diagnosis, not decoration: this bug only reproduces on Windows machines we
  // cannot attach a debugger to, so the log has to answer "was the file still held,
  // and for how long" on its own. A report that says "it failed" without these numbers
  // is what sent the previous fix out unverified.
  it('reports each blocked attempt so the log can prove the file was held', async () => {
    const rename = vi
      .fn()
      .mockRejectedValueOnce(inUse('EPERM'))
      .mockRejectedValueOnce(inUse('EBUSY'))
      .mockResolvedValueOnce(undefined)
    const onRetry = vi.fn()
    await renameWithRetry('/tmp/a.tmp', '/out/a.flac', { rename, sleep: async () => {}, onRetry })
    expect(onRetry.mock.calls.map(([info]) => info)).toEqual([
      { attempt: 1, code: 'EPERM', waitMs: 100, path: '/out/a.flac' },
      { attempt: 2, code: 'EBUSY', waitMs: 200, path: '/out/a.flac' },
    ])
  })

  // The give-up path is the one a user actually reports, so it must be the loudest:
  // without a final record the log would show four retries and then silence, leaving
  // "did it eventually land?" unanswerable.
  it('reports the give-up separately from the retries', async () => {
    const rename = vi.fn().mockRejectedValue(inUse('EPERM'))
    const onRetry = vi.fn()
    await expect(
      renameWithRetry('/tmp/a.tmp', '/out/a.flac', { rename, sleep: async () => {}, onRetry }),
    ).rejects.toThrow(FILE_IN_USE_MARKER)
    expect(onRetry.mock.calls.map(([info]) => info).at(-1)).toEqual({
      attempt: 6,
      code: 'EPERM',
      waitMs: null,
      path: '/out/a.flac',
    })
  })

  // A rename that lands first try is the common case; logging it would bury the
  // interesting events under one line per converted track in a bulk run.
  it('stays silent when nothing blocked the rename', async () => {
    const onRetry = vi.fn()
    await renameWithRetry('/tmp/a.tmp', '/out/a.flac', {
      rename: vi.fn().mockResolvedValue(undefined),
      sleep: async () => {},
      onRetry,
    })
    expect(onRetry).not.toHaveBeenCalled()
  })
})

// When the rename never succeeds, convertAudio used to delete the temp — throwing away
// a file whose audio, tags and cues were all already written, because the cheapest step
// of the whole conversion failed. The work is rescued under a visible name instead.
describe('rescuePath', () => {
  // The temp is hidden (leading dot) and carries a random suffix no one can recognise,
  // so keeping it as-is would hide the rescued work rather than hand it back. The name
  // has to sit beside the intended output and read as an obvious sibling of it. The
  // suffix stays wordless on purpose: main has no UI locale, and a translated word
  // landing in the wrong language reads as corruption.
  it('names the rescue after the intended output, visibly', () => {
    expect(rescuePath('/music/Song.flac')).toBe('/music/Song~.flac')
  })

  // Two blocked conversions of the same track must not collide: the second rescue would
  // overwrite the first, losing exactly the work this exists to save.
  it('does not collide when a rescue already exists', () => {
    const taken = new Set(['/music/Song~.flac'])
    // Disambiguated by the app's existing "keep both" convention (uniqueOutputPath),
    // not a second scheme invented here.
    expect(rescuePath('/music/Song.flac', (p) => taken.has(p))).toBe('/music/Song~ (2).flac')
  })

  // Names carrying dots ("Artist - Track 2.0.flac") must keep every one of them: only
  // the real extension is the split point.
  it('keeps dots inside the name and only splits the extension', () => {
    expect(rescuePath('/music/Track 2.0.flac')).toBe('/music/Track 2.0~.flac')
  })
})

// An SMB NAS lists names in NFD and does not always find a file by its NFC spelling: the
// delete answered ENOENT for a temp still sitting in the folder, the cleanup took that as
// "already gone", and every retry left one more hidden copy of the track behind.
describe('removeTemp', () => {
  const nfc = '/nas/.Tiësto.tmp-1a2b3c4d.mp3'.normalize('NFC')
  const nfd = '/nas/.Tiësto.tmp-1a2b3c4d.mp3'.normalize('NFD')
  const enoent = (): Promise<never> =>
    Promise.reject(Object.assign(new Error('ENOENT'), { code: 'ENOENT' }))
  const nasUnlink = vi.fn((p: string) => (p === nfd ? Promise.resolve() : enoent()))

  it('deletes the temp under the spelling the folder lists when its own spelling is not found', async () => {
    nasUnlink.mockClear()
    const survived = await removeTemp(nfc, {
      unlink: nasUnlink,
      readdir: async () => ['.Tiësto.tmp-1a2b3c4d.mp3'.normalize('NFD'), 'Other.mp3'],
    })
    expect(survived).toBe(false)
    expect(nasUnlink).toHaveBeenLastCalledWith(nfd)
  })

  it('reports nothing left when the folder does not list it either', async () => {
    const survived = await removeTemp(nfc, { unlink: enoent, readdir: async () => ['Other.mp3'] })
    expect(survived).toBe(false)
  })

  it('reports the temp as left behind when the delete fails for another reason', async () => {
    const busy = (): Promise<never> =>
      Promise.reject(Object.assign(new Error('EBUSY'), { code: 'EBUSY' }))
    const survived = await removeTemp(nfc, { unlink: busy, readdir: async () => [] })
    expect(survived).toBe(true)
  })
})
