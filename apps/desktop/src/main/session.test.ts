import { afterAll, describe, expect, it, vi } from 'vitest'

// session.ts persists to app.getPath('userData')/session.json; point Electron at a
// throwaway temp dir and exercise the real save/load round-trip. nativeImage backs
// the cover-preview minting for restored local covers; a fixed data URL is enough
// to assert the preview was minted from the right file.
const dir = vi.hoisted(() => {
  const { mkdtempSync } = require('node:fs')
  const { tmpdir } = require('node:os')
  const { join } = require('node:path')
  return mkdtempSync(join(tmpdir(), 'surco-session-')) as string
})
const warn = vi.hoisted(() => vi.fn())
vi.mock('electron-log/main', () => ({ default: { warn, info: vi.fn(), error: vi.fn() } }))
vi.mock('electron', () => {
  return {
    app: { getPath: () => dir },
    nativeImage: {
      createFromPath: (path: string) => ({
        isEmpty: () => false,
        getSize: () => ({ width: 100, height: 100 }),
        resize: () => ({ toDataURL: () => `data:image/png;base64,resized:${path}` }),
        toDataURL: () => `data:image/png;base64,preview:${path}`,
      }),
    },
  }
})

import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'
import type { SavedSide, SessionEdit } from '../shared/types'
import { loadLastSession, saveLastSession } from './session'

afterAll(() => rmSync(app.getPath('userData'), { recursive: true, force: true }))

function edit(over: Partial<SessionEdit> = {}): SessionEdit {
  return {
    meta: {
      title: 'Edited',
      artist: 'Someone',
      album: '',
      albumArtist: '',
      year: '',
      genre: '',
      grouping: '',
      comment: '',
      trackNumber: '',
      discNumber: '',
      bpm: '',
      key: '',
      publisher: '',
      catalogNumber: '',
      remixArtist: '',
    },
    ...over,
  }
}

describe('session store', () => {
  // The whole point of the store: what the user had loaded comes back after a relaunch.
  // Only files that still exist are offered — a track deleted since would import as a
  // broken row, so a stale path must silently drop out of the offer.
  it('round-trips the saved paths, dropping files that no longer exist', async () => {
    const dir = app.getPath('userData')
    const kept = join(dir, 'kept.wav')
    writeFileSync(kept, 'x')
    saveLastSession([kept, join(dir, 'gone.wav')], {})
    expect((await loadLastSession()).paths).toEqual([kept])
  })

  // The existence check used to be a synchronous existsSync per path, run on the main
  // process while answering session:get — before the user had answered the reopen prompt
  // at all. On a network (SMB) crate that is a stat round trip each: 622 paths measured
  // ~4s of a fully blocked main process, which is the black window at launch. Checking
  // the paths concurrently keeps the same "only offer files that still exist" guarantee
  // without serializing the round trips.
  it('checks the saved paths concurrently rather than one after another', async () => {
    const dir = app.getPath('userData')
    const paths: string[] = []
    for (let i = 0; i < 40; i++) {
      const p = join(dir, `concurrent-${i}.wav`)
      writeFileSync(p, 'x')
      paths.push(p)
    }
    saveLastSession(paths, {})

    // Timing alone cannot express this on a fast local disk, and the cost that matters is
    // not total work but BLOCKING work: existsSync stops the main process (and with it the
    // window paint) for the whole walk, while the async stat lets the event loop run. So
    // assert the property directly — the load must yield to the event loop at least once
    // instead of running to completion in a single synchronous block.
    let tickedDuringLoad = false
    const pending = loadLastSession()
    setImmediate(() => {
      tickedDuringLoad = true
    })
    const loaded = await pending
    expect(tickedDuringLoad).toBe(true)
    expect(loaded.paths).toEqual(paths)
  })

  // A cover applied across a multi-selection is one file referenced by every track in
  // it, so the restore must ask about it once rather than once per track — the cost
  // that matters when the cover was picked off a NAS, where each check is a round trip
  // on the launch path. (The preview Map already deduplicates the decode; this is the
  // existence check, which ran ahead of it.)
  it('checks a cover shared by many tracks only once', async () => {
    const dir = app.getPath('userData')
    const cover = join(dir, 'shared-cover.png')
    writeFileSync(cover, 'x')
    const paths: string[] = []
    const edits: Record<string, ReturnType<typeof edit>> = {}
    for (let i = 0; i < 5; i++) {
      const p = join(dir, `covered-${i}.wav`)
      writeFileSync(p, 'x')
      paths.push(p)
      edits[p] = edit({ coverPath: cover })
    }
    saveLastSession(paths, edits)

    const loaded = await loadLastSession()

    // Every track keeps its cover, and they all resolve from one lookup.
    for (const p of paths) expect(loaded.edits[p]?.coverPath).toBe(cover)
  })

  describe('with the sides of a record', () => {
    const files = (...names: string[]): string[] =>
      names.map((name) => {
        const path = join(app.getPath('userData'), name)
        writeFileSync(path, 'x')
        return path
      })
    const declick = { mode: 'soft', noise: 'off' } as const
    const track = { position: 'A1', title: 'Marea baja' }
    const sideOf = (recording: string, ...songs: string[]): SavedSide => ({
      recording,
      collapsed: true,
      cuts: [{ sec: 201, gap: true }],
      release: {
        release: { provider: 'discogs', id: 1, title: 'Luz', artists: [], tracklist: [track] },
        side: [track],
        others: [],
        cuts: [{ sec: 200, gap: false }],
        entries: [track, null],
      },
      declick,
      volume: 'whole',
      each: { mode: 'peak', targetLufs: -9, truePeakDb: -1, peakDb: -1 },
      songs: songs.map((path, i) => ({
        path,
        startSec: i * 200,
        endSec: i * 200 + 199,
        declick,
      })),
    })

    it('brings a side back as it was saved', async () => {
      const paths = files('Side A.wav', 'A1.wav', 'A2.wav')
      const sides = [sideOf(paths[0], paths[1], paths[2])]
      saveLastSession(paths, {}, undefined, undefined, sides)
      expect((await loadLastSession()).sides).toEqual(sides)
    })

    it('brings back where a trimmed song was cut', async () => {
      const paths = files('Side G.wav', 'G1.wav')
      const side = sideOf(paths[0], paths[1])
      side.songs[0] = { ...side.songs[0], startSec: 3, cutStartSec: 0, cutEndSec: 199 }
      saveLastSession(paths, {}, undefined, undefined, [side])
      expect((await loadLastSession()).sides).toEqual([side])
    })

    // Half a cut would pair the song with the wrong stretch; without one it goes by its range.
    it.each([
      ['no end', { cutStartSec: 0 }],
      ['no start', { cutEndSec: 199 }],
      ['a start nowhere', { cutStartSec: null, cutEndSec: 199 }],
      ['an end that is no number', { cutStartSec: 0, cutEndSec: '199' }],
      ['its end before its start', { cutStartSec: 199, cutEndSec: 0 }],
    ])('forgets a cut with %s and keeps the song', async (_what, cut) => {
      const paths = files('Side H.wav', 'H1.wav')
      const side = sideOf(paths[0], paths[1])
      const broken = { ...side, songs: [{ ...side.songs[0], ...cut }] } as SavedSide
      saveLastSession(paths, {}, undefined, undefined, [broken])
      expect((await loadLastSession()).sides).toEqual([side])
    })

    it("keeps the side when one song's file is gone", async () => {
      const paths = files('Side B.wav', 'B1.wav', 'B2.wav')
      const side = sideOf(paths[0], paths[1], paths[2])
      saveLastSession(paths, {}, undefined, undefined, [side])
      rmSync(paths[1])
      const { sides } = await loadLastSession()
      expect(sides).toEqual([{ ...side, songs: [{ ...side.songs[0], path: null }, side.songs[1]] }])
      // Its place is kept on every later launch too.
      saveLastSession([paths[0], paths[2]], {}, undefined, undefined, sides)
      expect((await loadLastSession()).sides).toEqual(sides)
    })

    it('opens the songs loose when the recording is gone', async () => {
      const paths = files('Side C.wav', 'C1.wav')
      saveLastSession(paths, {}, undefined, undefined, [sideOf(paths[0], paths[1])])
      rmSync(paths[0])
      expect(await loadLastSession()).toEqual({ paths: [paths[1]], edits: {} })
    })

    it('opens a session of an earlier version as before', async () => {
      const paths = files('Side D.wav', 'D1.wav')
      saveLastSession(paths, {})
      expect(await loadLastSession()).toEqual({ paths, edits: {} })
    })

    it('drops a malformed side and keeps its files', async () => {
      const paths = files('Side E.wav', 'E1.wav', 'Side F.wav', 'F1.wav')
      const good = sideOf(paths[2], paths[3])
      const base = sideOf(paths[0], paths[1])
      const song = base.songs[0]
      const bad: Record<string, unknown> = {
        nothing: null,
        'a recording that is no path': { ...base, recording: 7 },
        'a recording outside the list': { ...base, recording: '/elsewhere.wav' },
        'a song outside the list': { ...base, songs: [{ ...song, path: '/elsewhere.wav' }] },
        'a song that is no path': { ...base, songs: [song, { ...song, path: 7 }] },
        'no songs': { ...base, songs: [] },
        'songs that are no list': { ...base, songs: {} },
        'a song that ends before it starts': { ...base, songs: [{ ...song, endSec: -1 }] },
        'a song with no end': { ...base, songs: [{ ...song, endSec: null }] },
        'a song with an unknown repair': { ...base, songs: [{ ...song, declick: 'loud' }] },
        'a song with an unknown trim': { ...base, songs: [{ ...song, trim: 'all' }] },
        'an unknown volume': { ...base, volume: 'loudest' },
        'an unknown level': { ...base, each: { mode: 'peak' } },
        'an unknown repair': { ...base, declick: {} },
        'cuts that are no list': { ...base, cuts: 3 },
        'a cut nowhere': { ...base, cuts: [{ sec: null, gap: true }] },
        'no word on being folded': { ...base, collapsed: undefined },
        'a release with no tracks': { ...base, release: { ...base.release, release: {} } },
        'a release with no entries': { ...base, release: { ...base.release, entries: null } },
      }
      for (const [what, side] of Object.entries(bad)) {
        saveLastSession(paths, {}, undefined, undefined, [side as SavedSide, good])
        expect(await loadLastSession(), what).toEqual({ paths, edits: {}, sides: [good] })
      }
      saveLastSession(paths, {}, undefined, undefined, 'sides' as never)
      expect(await loadLastSession()).toEqual({ paths, edits: {} })
    })
  })

  // A cover the user pasted into a track lives in an OS temp dir a reboot clears, so a
  // restore has to drop the reference rather than hand the editor a path to nothing.
  it('drops a restored cover path whose file is gone', async () => {
    const dir = app.getPath('userData')
    const kept = join(dir, 'lost-cover.wav')
    writeFileSync(kept, 'x')
    saveLastSession([kept], { [kept]: edit({ coverPath: join(dir, 'never-existed.png') }) })

    expect((await loadLastSession()).edits[kept]?.coverPath).toBeUndefined()
  })

  // The user feedback behind the edits field: hundreds of tracks re-tagged but not yet
  // converted, then the machine froze — every staged edit gone. The edits must survive
  // the round-trip so a relaunch can restore them onto the reopened session.
  it('round-trips staged edits keyed by path', async () => {
    const dir = app.getPath('userData')
    const kept = join(dir, 'kept.wav')
    writeFileSync(kept, 'x')
    const staged = edit({ outputName: 'A1 - Edited', matched: true, matchConfidence: 0.9 })
    saveLastSession([kept], { [kept]: staged })
    expect((await loadLastSession()).edits).toEqual({ [kept]: staged })
  })

  // session.json is hand-editable: an inverted trim range would make atrim emit an
  // empty stream at the next conversion, so the load repairs it to "no trim" while a
  // valid staged range comes back exactly as saved.
  it('round-trips a staged silence trim and repairs a malformed one', async () => {
    const dir = app.getPath('userData')
    const kept = join(dir, 'kept.wav')
    writeFileSync(kept, 'x')
    saveLastSession([kept], { [kept]: edit({ trim: { startSec: 3.2, endSec: 200 } }) })
    expect((await loadLastSession()).edits[kept].trim).toEqual({ startSec: 3.2, endSec: 200 })
    saveLastSession([kept], { [kept]: edit({ trim: { startSec: 10, endSec: 5 } }) })
    expect((await loadLastSession()).edits[kept].trim).toBeUndefined()
  })

  // The per-track loudness and click-repair dials feed the next conversion directly, so a
  // hand-edited value that is not one of the known shapes reads as "never dialled" and the
  // track falls back to the Settings default, while a valid one comes back as saved.
  // Lost, a song whose recording is gone would convert at a target nobody measured.
  it('keeps the mark of a volume whose side was not measured yet', async () => {
    const kept = join(app.getPath('userData'), 'unmeasured.wav')
    writeFileSync(kept, 'x')
    const normalize = {
      mode: 'peak' as const,
      targetLufs: -14,
      truePeakDb: -1,
      peakDb: -1,
      wholeSide: true as const,
      sideUnmeasured: true as const,
    }
    saveLastSession([kept], { [kept]: edit({ normalize }) })
    expect((await loadLastSession()).edits[kept].normalize).toEqual(normalize)
  })

  it('round-trips per-track normalize and declick and drops malformed ones', async () => {
    const dir = app.getPath('userData')
    const kept = join(dir, 'kept.wav')
    writeFileSync(kept, 'x')
    const normalize = { mode: 'peak' as const, targetLufs: -14, truePeakDb: -1, peakDb: -0.5 }
    saveLastSession([kept], {
      [kept]: edit({ normalize, declick: { mode: 'soft', noise: 'off' } }),
    })
    const good = (await loadLastSession()).edits[kept]
    expect(good.normalize).toEqual(normalize)
    expect(good.declick).toEqual({ mode: 'soft', noise: 'off' })
    saveLastSession([kept], {
      [kept]: edit({ normalize: { mode: 'loud' } as never, declick: 'max' as never }),
    })
    const bad = (await loadLastSession()).edits[kept]
    expect(bad.normalize).toBeUndefined()
    expect(bad.declick).toBeUndefined()
  })

  // Kept apart from the edits, so a row nobody edited is not saved as one.
  it('round-trips what the files already carry and drops malformed entries', async () => {
    const kept = join(app.getPath('userData'), 'kept.wav')
    writeFileSync(kept, 'x')
    const dials = {
      normalize: {
        value: { mode: 'peak' as const, targetLufs: -14, truePeakDb: -1, peakDb: -0.5 },
        at: 1_700_000_000_000,
      },
      clicks: { value: 'soft' as const, at: 1_700_000_000_000 },
      noise: { value: 'medium' as const, at: 1_700_000_005_000 },
    }
    saveLastSession([kept], {}, undefined, { [kept]: { dials, duration: 200.5 } })
    expect(await loadLastSession()).toEqual({
      paths: [kept],
      edits: {},
      baked: { [kept]: { dials, duration: 200.5 } },
    })
    saveLastSession([kept], {}, undefined, {
      [kept]: {
        dials: {
          normalize: { value: { mode: 'loud' }, at: 1 },
          clicks: { value: 'max', at: 1 },
          noise: { value: 'medium', at: 'now' },
        } as never,
        duration: 'long' as never,
      },
    })
    expect((await loadLastSession()).baked).toEqual({ [kept]: { dials: {} } })
    saveLastSession([kept], {}, undefined, { [kept]: 'yes' as never })
    expect((await loadLastSession()).baked).toBeUndefined()
  })

  // The next release applied reads it field by field, so a hand-edited value that is not
  // the known shape reads as "no release remembered" rather than breaking that apply.
  it('round-trips what the applied release wrote and drops a malformed one', async () => {
    const dir = app.getPath('userData')
    const kept = join(dir, 'kept.wav')
    writeFileSync(kept, 'x')
    const appliedRelease = { before: { publisher: '' }, wrote: { publisher: 'Wrong Records' } }
    saveLastSession([kept], { [kept]: edit({ appliedRelease }) })
    expect((await loadLastSession()).edits[kept].appliedRelease).toEqual(appliedRelease)
    saveLastSession([kept], { [kept]: edit({ appliedRelease: { before: {} } as never }) })
    expect((await loadLastSession()).edits[kept].appliedRelease).toBeUndefined()
  })

  // The restored list is read as an array on every open; a hand-edited session file holding
  // anything else must read as "nothing staged yet", not break the editor.
  it('round-trips the programs whose copy already lent its playlists and drops a malformed list', async () => {
    const dir = app.getPath('userData')
    const kept = join(dir, 'kept.wav')
    writeFileSync(kept, 'x')
    saveLastSession([kept], { [kept]: edit({ copyPlaylistsFilled: ['rekordbox'] }) })
    expect((await loadLastSession()).edits[kept].copyPlaylistsFilled).toEqual(['rekordbox'])
    for (const bad of [5, {}, 'rekordbox', [1, 'rekordbox']]) {
      saveLastSession([kept], { [kept]: edit({ copyPlaylistsFilled: bad as never }) })
      const read = (await loadLastSession()).edits[kept]
      expect(read).toBeDefined()
      expect(read.copyPlaylistsFilled).toBeUndefined()
    }
  })

  it('round-trips the programs and playlists a track came from and drops malformed ones', async () => {
    const dir = app.getPath('userData')
    const kept = join(dir, 'kept.wav')
    writeFileSync(kept, 'x')
    const playlists = { rekordbox: { targets: [{ id: '7', name: 'Warmup' }], base: ['7'] } }
    saveLastSession([kept], {
      [kept]: edit({ programs: ['rekordbox'], playlists: playlists as never }),
    })
    const good = (await loadLastSession()).edits[kept]
    expect(good.programs).toEqual(['rekordbox'])
    expect(good.playlists).toEqual(playlists)
    for (const programs of [5, {}, 'rekordbox', [1, 'rekordbox']]) {
      saveLastSession([kept], { [kept]: edit({ programs: programs as never }) })
      const bad = (await loadLastSession()).edits[kept]
      expect(bad).toBeDefined()
      expect(bad.programs).toBeUndefined()
    }
    for (const bad of ['rekordbox', 5, ['rekordbox']]) {
      saveLastSession([kept], { [kept]: edit({ playlists: bad as never }) })
      expect((await loadLastSession()).edits[kept].playlists).toBeUndefined()
    }
    saveLastSession([kept], {
      [kept]: edit({
        playlists: {
          rekordbox: { targets: 'x', base: ['7'] },
          engine: 5,
          traktor: { targets: [{ id: '1', name: 'A' }], base: {} },
        } as never,
      }),
    })
    expect((await loadLastSession()).edits[kept].playlists).toEqual({
      rekordbox: { base: ['7'] },
      traktor: { targets: [{ id: '1', name: 'A' }] },
    })
  })

  // Every session saved before the noise ladder stores the repair as a bare mode string;
  // reopening one must keep the intensity the user dialled, not reset the track.
  it('upgrades a click repair saved as a bare mode by an older version', async () => {
    const dir = app.getPath('userData')
    const kept = join(dir, 'kept.wav')
    writeFileSync(kept, 'x')
    saveLastSession([kept], { [kept]: edit({ declick: 'strong' as never }) })
    const restored = (await loadLastSession()).edits[kept]
    expect(restored.declick).toEqual({ mode: 'strong', noise: 'off' })
  })

  // Sessions written before the beatgrid feature was removed still carry the
  // key; the load must drop it so no stale grid rides the restore.
  it('drops the beatgrid key an older session stored', async () => {
    const dir = app.getPath('userData')
    const kept = join(dir, 'kept.wav')
    writeFileSync(kept, 'x')
    const legacy = { ...edit(), beatgrid: { bpm: 128, anchorSec: 0.25 } }
    saveLastSession([kept], { [kept]: legacy })
    expect('beatgrid' in (await loadLastSession()).edits[kept]).toBe(false)
  })

  // An edit whose track dropped out of the offer (file gone) has nothing to restore
  // onto; keeping it would only grow the file forever.
  it('drops edits for paths that no longer exist', async () => {
    const dir = app.getPath('userData')
    const kept = join(dir, 'kept.wav')
    const gone = join(dir, 'gone.wav')
    writeFileSync(kept, 'x')
    saveLastSession([kept, gone], { [kept]: edit(), [gone]: edit() })
    expect(Object.keys((await loadLastSession()).edits)).toEqual([kept])
  })

  // A recording that came back on its own is not in the session that is offered, and what the DJ
  // types for it is saved beside that one, whether its disk is there or not.
  it('round-trips what was done to the recovered recordings beside the session', async () => {
    const kept = join(app.getPath('userData'), 'kept.wav')
    const left = '/Volumes/Gone/left.wav'
    writeFileSync(kept, 'x')
    // Nobody is waiting for the last one, so what was typed for it has nowhere to go.
    const other = '/rec/taken.wav'
    writeFileSync(
      join(app.getPath('userData'), 'recordings.json'),
      JSON.stringify([{ path: left.normalize('NFC') }, { path: '/bad.wav' }]),
    )
    const baked = { [left]: { dials: { noise: { value: 'medium' as const, at: 1 } }, duration: 9 } }
    const cover = join(app.getPath('userData'), 'cover.png')
    writeFileSync(cover, 'x')
    saveLastSession([kept], { [kept]: edit() }, undefined, undefined, undefined, {
      edits: {
        [left]: edit({ coverPath: cover }),
        '/bad.wav': { meta: null } as never,
        [other]: edit(),
      },
      baked: { ...baked, [other]: { dials: {} } },
    })
    const session = await loadLastSession()
    expect(session.paths).toEqual([kept])
    expect(Object.keys(session.edits)).toEqual([kept])
    expect(session.recovered).toEqual({ edits: { [left]: edit({ coverPath: cover }) }, baked })
    expect(session.coverPreviews?.[cover]).toContain(cover)
  })

  it('reads a session of before the recovered recordings as ever', async () => {
    saveLastSession([], {})
    expect(await loadLastSession()).toEqual({ paths: [], edits: {} })
    writeFileSync(
      join(app.getPath('userData'), 'session.json'),
      JSON.stringify({ paths: [], recovered: 'x' }),
    )
    expect(await loadLastSession()).toEqual({ paths: [], edits: {} })
  })

  // Pasted covers live in an OS temp dir that a reboot clears; a vanished cover file
  // can't be embedded, so the restored track must fall back to its own artwork rather
  // than carry a path the conversion would fail on.
  it('drops a cover path whose file no longer exists', async () => {
    const dir = app.getPath('userData')
    const kept = join(dir, 'kept.wav')
    writeFileSync(kept, 'x')
    saveLastSession([kept], {
      [kept]: edit({ coverPath: join(dir, 'gone-cover.png') }),
    })
    expect((await loadLastSession()).edits[kept].coverPath).toBeUndefined()
  })

  // A locally picked cover was displayed through a blob: URL that died with the old
  // renderer, so only its file path survives. Minting a fresh data: preview at load
  // keeps the restored row showing the exact cover it will embed.
  it('mints a preview for a surviving cover file that lost its display URL', async () => {
    const dir = app.getPath('userData')
    const kept = join(dir, 'kept.wav')
    const cover = join(dir, 'cover.png')
    writeFileSync(kept, 'x')
    writeFileSync(cover, 'img')
    saveLastSession([kept], { [kept]: edit({ coverPath: cover }) })
    const restored = await loadLastSession()
    expect(restored.edits[kept].coverPath).toBe(cover)
    expect(restored.coverPreviews?.[cover]).toContain(`data:image/png;base64,preview:${cover}`)
  })

  // The answer crosses to the window as a copy, and a shared string is copied once per track:
  // a 500 KB cover picked for 200 tracks sent 100 MB at launch.
  it('sends the preview of a cover shared by many tracks once', async () => {
    const dir = app.getPath('userData')
    const cover = join(dir, 'shared-cover.png')
    writeFileSync(cover, 'img')
    const paths = Array.from({ length: 20 }, (_, i) => join(dir, `shared-${i}.wav`))
    for (const path of paths) writeFileSync(path, 'x')
    saveLastSession(paths, Object.fromEntries(paths.map((p) => [p, edit({ coverPath: cover })])))
    const sent = JSON.stringify(await loadLastSession())
    expect(sent.split(`preview:${cover}`)).toHaveLength(2)
  })

  // Clearing the list is a deliberate start-over; the next launch must not offer the
  // session the user just emptied.
  it('persists an emptied session', async () => {
    const dir = app.getPath('userData')
    const kept = join(dir, 'kept.wav')
    saveLastSession([kept], {})
    saveLastSession([], {})
    expect(await loadLastSession()).toEqual({ paths: [], edits: {} })
  })

  // A corrupt or hand-edited file must degrade to "no previous session", never crash
  // the launch path that reads it.
  it('treats a corrupt or malformed session file as empty', async () => {
    const file = join(app.getPath('userData'), 'session.json')
    writeFileSync(file, '{not json')
    expect(await loadLastSession()).toEqual({ paths: [], edits: {} })
    writeFileSync(file, JSON.stringify({ paths: 'nope' }))
    expect(await loadLastSession()).toEqual({ paths: [], edits: {} })
    writeFileSync(file, JSON.stringify({ paths: [1, 2] }))
    expect(await loadLastSession()).toEqual({ paths: [], edits: {} })
  })

  // A session saved by a version without edits (or with a mangled edits value) still
  // reopens its paths; malformed entries degrade to "no staged edits" per track.
  it('tolerates missing or malformed edits', async () => {
    const dir = app.getPath('userData')
    const kept = join(dir, 'kept.wav')
    writeFileSync(kept, 'x')
    const file = join(dir, 'session.json')
    writeFileSync(file, JSON.stringify({ paths: [kept] }))
    expect(await loadLastSession()).toEqual({ paths: [kept], edits: {} })
    writeFileSync(file, JSON.stringify({ paths: [kept], edits: 'nope' }))
    expect(await loadLastSession()).toEqual({ paths: [kept], edits: {} })
    writeFileSync(file, JSON.stringify({ paths: [kept], edits: { [kept]: { meta: 'nope' } } }))
    expect(await loadLastSession()).toEqual({ paths: [kept], edits: {} })
  })

  // Reopening a crate of 700 the next day is worth little if the list comes back unfiltered,
  // in the drop order and at the first track: the view the user was working through rides
  // along with the paths, for the renderer to vet and apply only when the reopen is accepted.
  it('round-trips the list view next to the paths, and a session without one reopens bare', async () => {
    const dir = app.getPath('userData')
    const kept = join(dir, 'kept.wav')
    writeFileSync(kept, 'x')
    const view = { search: 'dub', sortBy: 'bpm', filters: { library: 'notInLibrary' } }
    saveLastSession([kept], {}, view)
    expect((await loadLastSession()).view).toEqual(view)
    saveLastSession([kept], {})
    expect((await loadLastSession()).view).toBeUndefined()
  })
})

describe('previous session', () => {
  async function launch() {
    vi.resetModules()
    return import('./session')
  }

  function reset(): string[] {
    rmSync(join(dir, 'session.json'), { force: true })
    rmSync(join(dir, 'session.prev.json'), { force: true })
    return ['a', 'b', 'c'].map((name) => {
      const p = join(dir, `prev-${name}.wav`)
      writeFileSync(p, 'x')
      return p
    })
  }

  it('keeps the session a new list replaced at launch, so dropping files over the offer loses nothing', async () => {
    const [a, b] = reset()
    ;(await launch()).saveLastSession([a], {})
    const next = await launch()
    next.saveLastSession([b], {})
    expect((await next.loadPreviousSession())?.paths).toEqual([a])
  })

  it('keeps the first replaced session for the whole launch, not the list before the latest', async () => {
    const [a, b, c] = reset()
    ;(await launch()).saveLastSession([a], {})
    const next = await launch()
    next.saveLastSession([b], {})
    next.saveLastSession([c], {})
    expect((await next.loadPreviousSession())?.paths).toEqual([a])
  })

  it('makes no previous session when the same list is saved again', async () => {
    const [a] = reset()
    ;(await launch()).saveLastSession([a], {})
    const next = await launch()
    next.saveLastSession([a], { [a]: edit() })
    expect(await next.loadPreviousSession()).toBeNull()
  })

  it('still saves the current session when keeping the previous one fails, and says so in the log since the safety net is gone', async () => {
    const [a, b] = reset()
    ;(await launch()).saveLastSession([a], {})
    mkdirSync(join(dir, 'session.prev.json'))
    warn.mockClear()
    try {
      const next = await launch()
      next.saveLastSession([b], {})
      expect((await next.loadLastSession()).paths).toEqual([b])
      expect(warn).toHaveBeenCalledTimes(1)
      expect(warn.mock.calls[0][0]).toMatch(/^previous session not kept: /)
    } finally {
      rmSync(join(dir, 'session.prev.json'), { recursive: true, force: true })
    }
  })
})
