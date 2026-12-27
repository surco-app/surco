import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const unlinkGate = vi.hoisted(() => ({ hold: null as Promise<void> | null, calls: 0 }))
// Two folders stand in for two volumes: a rename between them fails as it does from
// userData to a NAS, and the copy can be cut halfway like a share dropping mid-transfer.
const volumes = vi.hoisted(() => ({ apart: false, cutCopy: false, held: '' }))
vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs/promises')>()
  const { dirname } = await import('node:path')
  const unlink: typeof real.unlink = async (path) => {
    unlinkGate.calls++
    if (unlinkGate.hold) await unlinkGate.hold
    if (path === volumes.held)
      throw Object.assign(new Error('EBUSY: resource busy or locked, unlink'), { code: 'EBUSY' })
    return real.unlink(path)
  }
  const rename: typeof real.rename = async (from, to) => {
    if (volumes.apart && dirname(String(from)) !== dirname(String(to)))
      throw Object.assign(new Error('EXDEV: cross-device link not permitted'), { code: 'EXDEV' })
    return real.rename(from, to)
  }
  const copyFile: typeof real.copyFile = async (from, to, mode) => {
    if (!volumes.cutCopy) return real.copyFile(from, to, mode)
    const bytes = await real.readFile(from)
    await real.writeFile(to, bytes.subarray(0, bytes.length / 2))
    throw Object.assign(new Error('EIO: i/o error, copyfile'), { code: 'EIO' })
  }
  return { ...real, unlink, rename, copyFile }
})

import { TRASH_MIN_FREE_BYTES } from '../shared/trash'
import { setBakedFiles } from './bakedFiles'
import { createSurcoTrash, type SurcoTrash } from './surcoTrash'

const DAY = 24 * 60 * 60 * 1000

let root: string
let music: string
let trash: SurcoTrash

beforeEach(() => {
  volumes.apart = false
  volumes.cutCopy = false
  volumes.held = ''
  setBakedFiles({})
  root = mkdtempSync(join(tmpdir(), 'surco-trash-'))
  music = join(root, 'music')
  mkdirSync(music)
  trash = createSurcoTrash(join(root, 'trash'), { retentionDays: 30, maxBytes: 1000 })
})

function song(name: string, bytes = 100): string {
  const p = join(music, name)
  writeFileSync(p, Buffer.alloc(bytes, 0x41))
  return p
}

// "Replace the original" is the one action Surco takes that cannot be undone: the
// converted file lands on the source's own path and the source is gone. Every defect in
// the write path — four in one week — costs the user the file rather than a redo. The
// trash keeps what was replaced for a while, so a bad write is a restore, not a loss.
describe('stashing a replaced original', () => {
  // The conversion's rename is what replaces it. Until that lands the source is the
  // user's only copy, and a NAS where the rename failed could not take a moved one back.
  it('copies the file and leaves the original on its path for the rename to replace', async () => {
    const original = song('Track.aiff')
    const entry = await trash.stash(original, 'replaced', join(music, 'Track.aiff'))
    expect(entry).not.toBeNull()
    expect(readFileSync(original).length).toBe(100)
    expect(readFileSync(entry?.storedPath as string).length).toBe(100)
    expect(entry).toMatchObject({
      name: 'Track.aiff',
      originalPath: original,
      bytes: 100,
      reason: 'replaced',
    })
    expect((await trash.list()).map((e) => e.id)).toEqual([entry?.id])
  })

  it('answers null for a file that is not there, rather than inventing an entry', async () => {
    expect(await trash.stash(join(music, 'gone.wav'), 'deleted')).toBeNull()
    expect(await trash.list()).toEqual([])
  })

  it('keeps two originals with the same name apart', async () => {
    const a = await trash.stash(song('Same.wav'), 'deleted')
    const b = await trash.stash(song('Same.wav'), 'deleted')
    expect(a?.storedPath).not.toBe(b?.storedPath)
    expect(readFileSync(a?.storedPath as string).length).toBe(100)
    expect(readFileSync(b?.storedPath as string).length).toBe(100)
  })
})

// A format change moves the old original into the trash, which from a NAS is a copy and
// an unlink. When Windows refuses the unlink, the original is still where it was; the
// copy already made would sit in the trash with no entry naming it, a duplicate the user
// can neither see nor restore and the cap does not count.
describe('an original that cannot leave its folder', () => {
  it('keeps no unrecorded copy when the move cannot remove the original', async () => {
    const original = song('Track.wav')
    volumes.apart = true
    volumes.held = original
    await expect(trash.stash(original, 'renamed')).rejects.toThrow('EBUSY')
    expect(readFileSync(original).length).toBe(100)
    expect(readdirSync(join(root, 'trash', 'items'))).toEqual([])
    expect(await trash.list()).toEqual([])
  })
})

// A backup taken between two restores was judged by its time alone, and passed for one that had
// a filter its file had lost with the first restore.
describe('what a file carries', () => {
  it('is kept with every backup of it, none included', async () => {
    const [a, b, c] = [song('a.aiff'), song('b.aiff'), song('c.aiff')]
    const baked = { clicks: { value: 'soft' as const, at: 1 } }
    setBakedFiles({ [a]: baked, [b]: {} })
    expect((await trash.stash(a, 'replaced', a))?.baked).toEqual(baked)
    expect((await trash.stash(b, 'deleted'))?.baked).toEqual({})
    expect(await trash.stash(c, 'replaced')).not.toHaveProperty('baked')
  })
})

describe('restoring', () => {
  it('puts the file back where it was', async () => {
    const original = song('Track.aiff')
    const entry = await trash.stash(original, 'deleted')
    const result = await trash.restore(entry?.id as string)
    expect(result.restoredTo).toBe(original)
    expect(readFileSync(original).length).toBe(100)
    expect(await trash.list()).toEqual([])
  })

  // The converted file now sits on the original's path. Restoring must not destroy it
  // either: it takes the original's place in the trash, so the user can go back and
  // forth without ever losing a version.
  it('moves whatever now occupies the path into the trash instead of overwriting it', async () => {
    const original = song('Track.aiff', 100)
    const entry = await trash.stash(original, 'replaced')
    writeFileSync(original, Buffer.alloc(50, 0x42))
    const result = await trash.restore(entry?.id as string)
    expect(readFileSync(original).length).toBe(100)
    expect(result.displaced?.reason).toBe('restored-over')
    expect(result.displaced?.bytes).toBe(50)
    const left = await trash.list()
    expect(left.map((e) => e.reason)).toEqual(['restored-over'])
  })

  // Restored in its turn, the file set aside must not have its noise reduced a second time.
  it('keeps with the file it sets aside what was already written into it', async () => {
    const original = song('Track.aiff', 100)
    const entry = await trash.stash(original, 'replaced')
    const baked = { noise: { value: 'medium' as const, at: 1 } }
    setBakedFiles({ [original]: baked })
    await trash.restore(entry?.id as string)
    expect((await trash.list())[0].baked).toEqual(baked)
  })

  // Setting the occupant aside must not make room under the cap: the room would come
  // out of the oldest entry, and that can be the very copy being restored.
  it('restores a copy that the occupant alone would push past the cap', async () => {
    const original = song('Track.aiff', 600)
    const entry = await trash.stash(original, 'replaced')
    writeFileSync(original, Buffer.alloc(600, 0x42))
    await trash.restore(entry?.id as string)
    expect(readFileSync(original)[0]).toBe(0x41)
  })

  it('recreates a folder the user has deleted since', async () => {
    const original = song('Track.aiff')
    const entry = await trash.stash(original, 'replaced')
    const { rmSync } = await import('node:fs')
    rmSync(music, { recursive: true })
    await trash.restore(entry?.id as string)
    expect(existsSync(original)).toBe(true)
  })

  // Restoring to a NAS copies across volumes. Copied straight onto the library path, a
  // share that dropped halfway left a truncated track where the user's file belongs,
  // under its real name, for the DJ software to load.
  it('leaves nothing at the library path when the copy back is cut halfway', async () => {
    const original = song('Track.aiff')
    const entry = await trash.stash(original, 'deleted')
    volumes.apart = true
    volumes.cutCopy = true
    await expect(trash.restore(entry?.id as string)).rejects.toThrow()
    expect(existsSync(original)).toBe(false)
    expect(readdirSync(music)).toEqual([])
    expect(readFileSync(entry?.storedPath as string).length).toBe(100)
  })

  it('restores across volumes in full', async () => {
    const original = song('Track.aiff')
    const entry = await trash.stash(original, 'deleted')
    volumes.apart = true
    await trash.restore(entry?.id as string)
    expect(readFileSync(original).length).toBe(100)
    expect(readdirSync(music)).toEqual(['Track.aiff'])
  })

  // The copy back landed, but the stored copy would not go (an antivirus holding it on
  // Windows). Undoing the move then deleted the file just restored, leaving the library
  // path empty after its occupant had already gone to the backups. The restored file stays;
  // the stored copy, no longer listed, is cleared by the sweep of unnamed files.
  it('keeps the restored file when the stored copy cannot be removed', async () => {
    const original = song('Track.aiff')
    const entry = await trash.stash(original, 'deleted')
    volumes.apart = true
    volumes.held = entry?.storedPath as string

    const result = await trash.restore(entry?.id as string)

    expect(result.restoredTo).toBe(original)
    expect(readFileSync(original).length).toBe(100)
    expect(await trash.list()).toEqual([])
  })

  it('rejects an id it does not know', async () => {
    await expect(trash.restore('nope')).rejects.toThrow()
  })
})

describe('removing and emptying', () => {
  it('deletes one entry for good', async () => {
    const entry = await trash.stash(song('A.wav'), 'deleted')
    await trash.remove(entry?.id as string)
    expect(existsSync(entry?.storedPath as string)).toBe(false)
    expect(await trash.list()).toEqual([])
  })

  it('empties everything', async () => {
    await trash.stash(song('A.wav'), 'deleted')
    await trash.stash(song('B.wav'), 'deleted')
    await trash.empty()
    expect(await trash.list()).toEqual([])
  })

  // One copy that cannot be deleted (a file still held open on Windows) stopped the loop
  // before the list was written: the copies already deleted stayed listed, pointing at files
  // that were gone, and Restore on them failed. Each copy is settled on its own, the list
  // keeps exactly the ones still on disk, and the failure is still reported.
  it('lists only the copies it could not delete when one of them is held open', async () => {
    const a = await trash.stash(song('A.wav'), 'deleted')
    const b = await trash.stash(song('B.wav'), 'deleted')
    volumes.held = a?.storedPath as string

    await expect(trash.empty()).rejects.toThrow('EBUSY')

    expect((await trash.list()).map((e) => e.id)).toEqual([a?.id])
    expect(existsSync(b?.storedPath as string)).toBe(false)
  })
})

// A DJ replacing a whole crate of AIFFs would fill a disk if the trash kept everything
// forever, so it keeps what is recent and what fits: entries older than the retention
// go, and past the size cap the oldest go first until it fits.
describe('sweeping', () => {
  it('drops entries older than the retention', async () => {
    const now = Date.now()
    const fresh = await trash.stash(song('Fresh.wav'), 'deleted', undefined, now - 1 * DAY)
    const old = await trash.stash(song('Old.wav'), 'deleted', undefined, now - 31 * DAY)
    const swept = await trash.sweep(now)
    expect(swept.map((e) => e.id)).toEqual([old?.id])
    expect((await trash.list()).map((e) => e.id)).toEqual([fresh?.id])
    expect(existsSync(old?.storedPath as string)).toBe(false)
  })

  it('drops the oldest entries until the total fits under the cap', async () => {
    const now = Date.now()
    const roomy = createSurcoTrash(join(root, 'trash'), { retentionDays: 30, maxBytes: 2000 })
    const first = await roomy.stash(song('1.wav', 600), 'deleted', undefined, now - 3 * DAY)
    const second = await roomy.stash(song('2.wav', 600), 'deleted', undefined, now - 2 * DAY)
    const third = await roomy.stash(song('3.wav', 300), 'deleted', undefined, now - 1 * DAY)
    const swept = await trash.sweep(now)
    expect(swept.map((e) => e.id)).toEqual([first?.id])
    expect((await trash.list()).map((e) => e.id)).toEqual([third?.id, second?.id])
  })

  // The sweep runs at launch, and a DJ keeps the app open through a whole crate: a cap
  // that only held at the next start let one session grow the copies past 10 GB. The
  // room is made BEFORE the stash, not swept after it — the copy just taken is what a
  // failed rename restores from, and a sweep behind it could discard exactly that one.
  it('makes room under the cap before stashing, without waiting for a sweep', async () => {
    const first = await trash.stash(song('1.wav', 600), 'replaced')
    const second = await trash.stash(song('2.wav', 600), 'replaced')
    expect((await trash.list()).map((e) => e.id)).toEqual([second?.id])
    expect(existsSync(first?.storedPath as string)).toBe(false)
  })

  it('survives a stored file that vanished under it', async () => {
    const entry = await trash.stash(song('A.wav'), 'deleted', undefined, Date.now() - 40 * DAY)
    const { rmSync } = await import('node:fs')
    rmSync(entry?.storedPath as string)
    await expect(trash.sweep()).resolves.toHaveLength(1)
    expect(await trash.list()).toEqual([])
  })
})

// Under «Nunca» an overwritten original waits in Copias for the self-check (see
// settleHeldOriginal). It must not cost the copies never still keeps, such as the review's
// Undo, nor be swept away before its verdict says whether the DJ needs it.
describe('an original held for the self-check', () => {
  it('never evicts a copy already in Copias to make room for itself', async () => {
    const review = await trash.stash(song('review.mp3', 600), 'replaced')
    const held = await trash.stash(song('big.wav', 600), 'renamed', '/big.flac', undefined, true)
    expect(held).toBeNull()
    expect((await trash.list()).map((e) => e.id)).toEqual([review?.id])
    expect(existsSync(review?.storedPath as string)).toBe(true)
  })

  it('a batch of large files holds what fits and leaves the review copy in place', async () => {
    const review = await trash.stash(song('review.mp3', 200), 'replaced')
    const held = []
    for (let i = 0; i < 4; i++)
      held.push(await trash.stash(song(`${i}.wav`, 300), 'renamed', `/${i}.flac`, undefined, true))
    expect(held.map((e) => e !== null)).toEqual([true, true, false, false])
    expect((await trash.list()).map((e) => e.id).sort()).toEqual(
      [review?.id, held[0]?.id, held[1]?.id].sort(),
    )
  })

  it('leaves even an expired copy for the sweep, taking only free room', async () => {
    const old = await trash.stash(song('old.mp3'), 'deleted', undefined, Date.now() - 40 * DAY)
    await trash.stash(song('big.wav', 300), 'renamed', '/big.flac', undefined, true)
    expect((await trash.list()).map((e) => e.id)).toContain(old?.id)
  })

  it('is never pruned while held, by a later copy or by the sweep', async () => {
    const held = await trash.stash(song('big.wav', 600), 'renamed', '/big.flac', undefined, true)
    expect(await trash.stash(song('next.mp3', 600), 'replaced')).toBeNull()
    await trash.sweep(Date.now() + 40 * DAY)
    expect((await trash.list()).map((e) => e.id)).toEqual([held?.id])
    expect(existsSync(held?.storedPath as string)).toBe(true)
  })

  it('is a copy like any other once released', async () => {
    const held = await trash.stash(song('big.wav', 600), 'renamed', '/big.flac', undefined, true)
    trash.release(held?.id as string)
    const next = await trash.stash(song('next.mp3', 600), 'replaced')
    expect((await trash.list()).map((e) => e.id)).toEqual([next?.id])
  })
})

// A batch of 30 or 40 large sources removed after output went past the cap, and each one
// evicted the oldest copies to fit: the first sources of the same batch and every older
// backup were deleted for good minutes later. Such a source only takes room that is free.
describe('a source removed after output', () => {
  const moved = (name: string, bytes: number) =>
    trash.stash(song(name, bytes), 'moved', `/out/${name}`, undefined, undefined, {
      evictsNothing: true,
    })

  it('evicts no backup to make room for itself and leaves the source where it is', async () => {
    const older = await trash.stash(song('older.mp3', 600), 'replaced')
    expect(await moved('source.aiff', 600)).toBeNull()
    expect((await trash.list()).map((e) => e.id)).toEqual([older?.id])
    expect(existsSync(older?.storedPath as string)).toBe(true)
    expect(existsSync(join(music, 'source.aiff'))).toBe(true)
  })

  it('is kept under its own reason when it fits in the free room', async () => {
    const older = await trash.stash(song('older.mp3', 300), 'replaced')
    const entry = await moved('source.aiff', 300)
    expect(entry?.reason).toBe('moved')
    expect((await trash.list()).map((e) => e.id).sort()).toEqual([older?.id, entry?.id].sort())
    expect(existsSync(join(music, 'source.aiff'))).toBe(false)
  })
})

describe('stashes that overlap', () => {
  it('keeps the entry of a copy taken while an earlier stash was still pruning', async () => {
    for (let i = 0; i < 9; i++)
      await trash.stash(song(`old${i}.aiff`), 'deleted', undefined, Date.now() - (9 - i) * 1000)
    let release = (): void => {}
    unlinkGate.hold = new Promise((r) => {
      release = r
    })
    unlinkGate.calls = 0
    const first = trash.stash(song('First.aiff', 200), 'replaced')
    await vi.waitFor(() => expect(unlinkGate.calls).toBe(1))
    unlinkGate.hold = null
    const pending = trash.stash(song('Second.aiff'), 'replaced')
    release()
    await first
    const second = await pending

    expect((await trash.list()).map((e) => e.id)).toContain(second?.id)
  })

  // A batch converts several tracks at once, so their stashes overlap. Each one sized its
  // room from the trash as it stood before any of them had written, so both copies went
  // in and the trash ended past the cap the user set, or past the disk's last free gigabytes.
  it('holds the cap when two stashes run at the same time', async () => {
    const [first, second] = await Promise.all([
      trash.stash(song('1.wav', 600), 'replaced'),
      trash.stash(song('2.wav', 600), 'replaced'),
    ])
    expect(first).not.toBeNull()
    expect(second).not.toBeNull()
    const held = (await trash.list()).reduce((sum, e) => sum + e.bytes, 0)
    expect(held).toBeLessThanOrEqual(1000)
  })

  it('empties without dropping a copy taken while it was deleting the others', async () => {
    await trash.stash(song('Old.aiff'), 'deleted')
    let release = (): void => {}
    unlinkGate.hold = new Promise((r) => {
      release = r
    })
    unlinkGate.calls = 0
    const emptying = trash.empty()
    await vi.waitFor(() => expect(unlinkGate.calls).toBe(1))
    unlinkGate.hold = null
    const taken = await trash.stash(song('Taken.aiff'), 'replaced')
    release()
    await emptying

    expect((await trash.list()).map((e) => e.id)).toEqual([taken?.id])
  })
})

describe('the manifest', () => {
  it('lists newest first and survives a reload from disk', async () => {
    await trash.stash(song('A.wav'), 'deleted', undefined, Date.now() - 2000)
    await trash.stash(song('B.wav'), 'deleted', undefined, Date.now() - 1000)
    const reopened = createSurcoTrash(join(root, 'trash'))
    expect((await reopened.list()).map((e) => e.name)).toEqual(['B.wav', 'A.wav'])
  })

  it('treats a corrupt manifest as empty rather than failing every call', async () => {
    mkdirSync(join(root, 'trash'), { recursive: true })
    writeFileSync(join(root, 'trash', 'trash.json'), '{not json')
    const t = createSurcoTrash(join(root, 'trash'))
    expect(await t.list()).toEqual([])
    expect(statSync(join(root, 'trash')).isDirectory()).toBe(true)
  })

  it('sets a corrupt manifest aside so the original paths it names are not overwritten', async () => {
    const entry = await trash.stash(song('Kept.aiff'), 'deleted')
    const manifest = join(root, 'trash', 'trash.json')
    writeFileSync(manifest, '{not json')
    await trash.stash(song('Next.aiff'), 'deleted')
    expect(readFileSync(`${manifest}.unreadable`, 'utf8')).toBe('{not json')
    expect(existsSync(entry?.storedPath as string)).toBe(true)
  })

  it('sweeps a stored file the manifest no longer names, but only once it outlives the retention', async () => {
    const orphan = await trash.stash(song('Lost.aiff'), 'deleted')
    writeFileSync(join(root, 'trash', 'trash.json'), '{not json')
    await trash.sweep()
    expect(existsSync(orphan?.storedPath as string)).toBe(true)
    await trash.sweep(Date.now() + 31 * DAY)
    expect(existsSync(orphan?.storedPath as string)).toBe(false)
  })

  // A deleted or renamed original is moved in, and a move keeps the file's own creation
  // date: a track bought years ago looked years past the retention, so the first sweep
  // after a lost manifest deleted every kept original at once. Its time in the trash is
  // what the retention measures. (Setting the file's date back moves its creation date
  // with it on macOS, which is what makes it an old file here.)
  it('measures an unnamed file from when it came in, not from when the file was created', async () => {
    const path = song('Bought In 2019.aiff')
    const longAgo = new Date(Date.now() - 400 * DAY)
    utimesSync(path, longAgo, longAgo)
    const orphan = await trash.stash(path, 'deleted')
    writeFileSync(join(root, 'trash', 'trash.json'), '{not json')
    await trash.sweep()
    expect(existsSync(orphan?.storedPath as string)).toBe(true)
  })
})

// The cap is the user's number and knows nothing of the disk: 10 GB of copies on a disk
// with 3 GB left fills it, and a full system disk breaks far more than Surco. The copies
// are a net, so they give way first — down to no copy at all.
describe('the free space on the disk', () => {
  it('drops old copies so the disk keeps its last few gigabytes free', async () => {
    let free = TRASH_MIN_FREE_BYTES + 1000
    const tight = createSurcoTrash(
      join(root, 'tight'),
      { retentionDays: 30, maxBytes: 1000 },
      async () => free,
    )
    const first = await tight.stash(song('1.wav', 300), 'replaced')
    free = TRASH_MIN_FREE_BYTES + 100
    const second = await tight.stash(song('2.wav', 300), 'replaced')
    expect((await tight.list()).map((e) => e.id)).toEqual([second?.id])
    expect(existsSync(first?.storedPath as string)).toBe(false)
  })

  it('keeps no copy at all when even an empty trash would not fit it', async () => {
    const full = createSurcoTrash(
      join(root, 'full'),
      { retentionDays: 30, maxBytes: 1000 },
      async () => TRASH_MIN_FREE_BYTES + 500,
    )
    const original = song('Big.wav', 600)
    expect(await full.stash(original, 'replaced')).toBeNull()
    expect(existsSync(original)).toBe(true)
  })
})

// Days and size used to be constants compiled into the app, so the sweep read them once
// when the trash was built. Now they are the user's, and Settings is saved while the app
// runs: a limit captured at launch would leave a tightened cap doing nothing until the
// next restart — the setting would look broken rather than delayed.
describe('limits the user can change while the app runs', () => {
  it('sweeps against the limits in force at that moment, not the ones it was built with', async () => {
    let limits = { retentionDays: 30, maxBytes: 1000 }
    const live = createSurcoTrash(join(root, 'live'), () => limits)
    await live.stash(song('a.aiff', 400), 'replaced')
    await live.stash(song('b.aiff', 400), 'replaced')
    expect((await live.sweep()).length).toBe(0)

    // The user drops the cap below what is already stored: the next sweep has to act on
    // the new value, dropping the oldest until the rest fits.
    limits = { retentionDays: 30, maxBytes: 500 }
    expect((await live.sweep()).length).toBe(1)
    expect((await live.list()).length).toBe(1)
  })

  it('applies a shortened retention to entries stashed under the old one', async () => {
    let limits = { retentionDays: 30, maxBytes: 100000 }
    const live = createSurcoTrash(join(root, 'live2'), () => limits)
    const old = Date.now() - 10 * DAY
    await live.stash(song('c.aiff'), 'replaced', undefined, old)
    expect((await live.sweep()).length).toBe(0)

    limits = { retentionDays: 7, maxBytes: 100000 }
    expect((await live.sweep()).length).toBe(1)
  })
})
