import { cpSync, mkdirSync, mkdtempSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: { getPath: () => '/tmp', isPackaged: false, getAppPath: () => '/tmp' },
  ipcMain: { handle: vi.fn() },
}))

vi.mock('./rekordboxProcess', () => ({ isRekordboxRunning: vi.fn(async () => false) }))

const OPENED = vi.hoisted(
  () => [] as { path: string; readonly: boolean; rawKey: boolean; closed: boolean }[],
)
vi.mock('./rekordboxDb', async (importOriginal) => {
  const real = await importOriginal<typeof import('./rekordboxDb')>()
  return {
    ...real,
    openRekordboxDb: (path: string, options?: { readonly?: boolean; key?: string }) => {
      const db = real.openRekordboxDb(path, options)
      if (!db) return db
      const seen = {
        path,
        readonly: options?.readonly === true,
        rawKey: options?.key?.startsWith("x'") === true,
        closed: false,
      }
      OPENED.push(seen)
      const close = db.close.bind(db)
      db.close = () => {
        seen.closed = true
        return close()
      }
      return db
    },
  }
})

import type { WebContents } from 'electron'
import { ipcMain } from 'electron'
import { makeRekordbox, rekordboxRow } from '../scenarios/rekordboxFixture'
import type { Verification } from '../shared/verification'
import { FILE_TYPES, openRekordboxDb } from './rekordboxDb'
import { repointTracks } from './rekordboxLibrary'
import type { QueueApply } from './rekordboxQueue'
import { buildTraktorTree, traktorCue } from './traktor4Fixture'
import { applyPatches } from './traktorNml'
import { nmlPatchOf, type QueuedNmlPatch } from './traktorPatchQueue'
import {
  appVerifyRegistry,
  libraryReaders,
  libraryRequeue,
  queueVerification,
  registerVerifyIpc,
  snapshotLibraries,
  verifyUpdateSender,
} from './verifyIpc'
import { createVerifyRegistry, type VerifyEntry, type VerifyRegistryDeps } from './verifyRegistry'
import { virtualdjLibraryRoots } from './virtualdjLibrary'
import { repointVirtualdjTracks } from './virtualdjTrackWrite'

type Db = NonNullable<ReturnType<typeof openRekordboxDb>>

function handlerFor(channel: string): (e: unknown, ...args: unknown[]) => Promise<unknown> {
  const call = vi.mocked(ipcMain.handle).mock.calls.findLast(([ch]) => ch === channel)
  if (!call) throw new Error(`no handler registered for ${channel}`)
  return call[1] as (e: unknown, ...args: unknown[]) => Promise<unknown>
}

const contents = (destroyed = false) => {
  const send = vi.fn<WebContents['send']>()
  return { send, isDestroyed: () => destroyed } as unknown as WebContents & { send: typeof send }
}

const realPath = (p: string) => p
const FROM = '/Volumes/Music/Artist/Title.aiff'
const TO = '/Volumes/Music/Artist/Title.wav'

const entry = (over: Partial<VerifyEntry> = {}): VerifyEntry => ({
  trackId: 'a',
  from: FROM,
  source: FROM,
  to: TO,
  samplesKept: true,
  originalKept: false,
  places: new Set(['file', 'rekordbox']),
  file: {
    path: TO,
    ext: '.wav',
    codec: 'pcm_s16le',
    samplesKept: true,
    trimmedSec: 0,
    tags: {},
    cover: 'untouched',
  },
  verification: { status: 'checking', checks: [] },
  ...over,
})

const collection = () =>
  makeRekordbox(join(mkdtempSync(join(tmpdir(), 'surco-verifyipc-')), 'rekordbox'), [
    { id: '100', path: FROM, title: 'Title', artist: 'Artist', fileType: 12, cuesMs: [1000, 2000] },
  ])

describe('verify IPC', () => {
  // The preload hands the renderer (trackId, verification) as two arguments, like the
  // progress events: every open window hears it, a closed one is skipped.
  it('a verify:update reaches the window that converted', () => {
    const open = contents()
    const closed = contents(true)
    const v: Verification = { status: 'ok', checks: [], job: 'j', seq: 1 }

    verifyUpdateSender(() => [open, closed])('a', v)

    expect(open.send).toHaveBeenCalledWith('verify:update', 'a', v)
    expect(closed.send).not.toHaveBeenCalled()
  })

  // A track main no longer knows (the app restarted since the conversion) cannot be
  // re-read: the renderer is told so by key, not left waiting.
  it('verify:retry with an unknown track id rejects with an error key', async () => {
    const deps = {} as VerifyRegistryDeps
    registerVerifyIpc(createVerifyRegistry(deps))

    await expect(handlerFor('verify:retry')({}, 'nope')).rejects.toThrow(
      /^SURCO_ERR:verifyUnknownTrack$/,
    )
    await expect(handlerFor('verify:retry')({}, 42)).rejects.toThrow(
      /^SURCO_ERR:verifyUnknownTrack$/,
    )
  })

  it('verify:retry answers what the registry decided', async () => {
    const retry = vi.fn(async () => 'rerun-job' as const)
    registerVerifyIpc({ retry, musicAdded: vi.fn(async () => {}) })

    await expect(handlerFor('verify:retry')({}, 'a')).resolves.toBe('rerun-job')
    expect(retry).toHaveBeenCalledWith('a')
  })

  it('verify:musicAdded hands the registry the track and the entry the add made', async () => {
    const musicAdded = vi.fn(async (_trackId: string, _pid: string) => {})
    registerVerifyIpc({ retry: vi.fn(async () => 'rechecked' as const), musicAdded })

    await handlerFor('verify:musicAdded')({}, 'a', 'PID')
    expect(musicAdded).toHaveBeenCalledWith('a', 'PID')
  })
})

describe('library readers', () => {
  // An open handle keeps the next write's wal_checkpoint busy, which fails its backup: the
  // read closes the collection as soon as it has its answer. It opens with the derived key:
  // the passphrase costs a key derivation on the main thread at every open.
  it('reads rekordbox read-only with the derived key and closes it right after', async () => {
    const path = collection()
    const readers = libraryReaders(
      { rekordbox: () => path, engine: () => '', traktor: () => '' },
      { realPath, bootVolume: () => 'Macintosh HD' },
    )
    OPENED.length = 0

    const results = await readers.readRekordbox([
      entry({ rekordbox: { id: '100', analysisDataPath: '', analysed: 0 } }),
    ])

    expect(results).toEqual([
      {
        place: 'rekordbox',
        state: 'mismatch',
        detail: { key: 'rekordboxStillOld', params: { format: 'AIFF' } },
      },
    ])
    expect(OPENED).toEqual([{ path, readonly: true, rawKey: true, closed: true }])
  })

  it('a library that is not there reads as unreadable', async () => {
    const readers = libraryReaders(
      { rekordbox: () => '', engine: () => '', traktor: () => '' },
      { realPath, bootVolume: () => 'Macintosh HD' },
    )

    expect(await readers.readRekordbox([entry()])).toBe('unreadable')
    expect(await readers.readEngine([entry()])).toBe('unreadable')
    expect(await readers.readTraktor([])).toBe('unreadable')
  })

  // The Engine row the job's own Engine DJ step wrote has no snapshot: it only has to be on
  // the written file.
  it('an Engine row the job added is checked as added', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'surco-verifyipc-engine-'))
    const seen: unknown[] = []
    const readers = libraryReaders(
      { rekordbox: () => '', engine: () => dir, traktor: () => '' },
      {
        realPath,
        bootVolume: () => 'Macintosh HD',
        openEngine: () => ({ close: () => {} }) as never,
        checkEngine: (_db, _dir, list) => {
          seen.push(...list)
          return list.map(() => ({ place: 'engine', state: 'ok', detail: { key: 'engineOk' } }))
        },
      },
    )

    await readers.readEngine([
      entry({ engineStep: true, engine: 'absent' }),
      entry({ engineStep: true, engine: { id: 1, quickCues: 'q', beatData: 'b', loops: 'l' } }),
      entry({ engine: 'unreadable' }),
    ])

    expect(seen.map((e) => (e as { added: boolean }).added)).toEqual([true, false, false])
  })

  // A track Engine never had gets its row from the queue apply with the playlists the job
  // asked for, the same as from the Engine DJ step.
  it('an Engine row the job put in playlists is checked as added, with them', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'surco-verifyipc-engine-'))
    const seen: unknown[] = []
    const readers = libraryReaders(
      { rekordbox: () => '', engine: () => dir, traktor: () => '' },
      {
        realPath,
        bootVolume: () => 'Macintosh HD',
        openEngine: () => ({ close: () => {} }) as never,
        checkEngine: (_db, _dir, list) => {
          seen.push(...list)
          return list.map(() => ({ place: 'engine', state: 'ok', detail: { key: 'engineOk' } }))
        },
      },
    )
    const house = [{ id: '10', name: 'House' }]

    await readers.readEngine([entry({ engine: 'absent', playlists: { engine: house } })])

    expect(seen).toEqual([expect.objectContaining({ added: true, playlists: house })])
  })
  // A track rekordbox never had gets its row from the queue apply: it is checked as added,
  // and in the playlists the job asked for.
  it('a rekordbox row the job added to playlists is checked as added, with them', async () => {
    const path = collection()
    const seen: unknown[] = []
    const readers = libraryReaders(
      { rekordbox: () => path, engine: () => '', traktor: () => '' },
      {
        realPath,
        bootVolume: () => 'Macintosh HD',
        checkRekordbox: (_db, list) => {
          seen.push(...list)
          return list.map(() => ({
            place: 'rekordbox',
            state: 'ok',
            detail: { key: 'rekordboxOk' },
          }))
        },
      },
    )
    const house = [{ id: 'p1', name: 'House' }]

    await readers.readRekordbox([
      entry({ rekordbox: 'absent', playlists: { rekordbox: house } }),
      entry({ rekordbox: { id: '100', analysisDataPath: '', analysed: 0 } }),
    ])

    expect(seen.map((e) => (e as { added: boolean }).added)).toEqual([true, false])
    expect(seen.map((e) => (e as { playlists?: unknown }).playlists)).toEqual([house, undefined])
  })

  // A repoint that moved the cues also emptied the analysis on purpose: without being told,
  // the check reads that write as a lost analysis and holds the old file back.
  it('tells the rekordbox check which repoints asked rekordbox to analyse again', async () => {
    const path = collection()
    const seen: unknown[] = []
    const readers = libraryReaders(
      { rekordbox: () => path, engine: () => '', traktor: () => '' },
      {
        realPath,
        bootVolume: () => 'Macintosh HD',
        checkRekordbox: (_db, list) => {
          seen.push(...list)
          return list.map(() => ({
            place: 'rekordbox',
            state: 'ok',
            detail: { key: 'rekordboxOk' },
          }))
        },
      },
    )
    const row = { id: '100', analysisDataPath: '', analysed: 0 }

    await readers.readRekordbox([
      entry({ rekordbox: row, cueShiftMs: 0 }),
      entry({ rekordbox: row }),
    ])

    expect(seen.map((e) => (e as { reanalysed?: boolean }).reanalysed)).toEqual([true, false])
  })

  // The check has to know the cut to tell cues that followed it from cues left behind.
  it('hands the Engine check the cut the conversion made', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'surco-verifyipc-engine-'))
    const seen: unknown[] = []
    const readers = libraryReaders(
      { rekordbox: () => '', engine: () => dir, traktor: () => '' },
      {
        realPath,
        bootVolume: () => 'Macintosh HD',
        openEngine: () => ({ close: () => {} }) as never,
        checkEngine: (_db, _dir, list) => {
          seen.push(...list)
          return list.map(() => ({ place: 'engine', state: 'ok', detail: { key: 'engineOk' } }))
        },
      },
    )

    await readers.readEngine([entry({ engineShift: { trimmedMs: 1900 } }), entry()])

    expect(seen.map((e) => (e as { shift?: unknown }).shift)).toEqual([
      { trimmedMs: 1900 },
      undefined,
    ])
  })

  it('hands the Engine check that the row was to be analysed again', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'surco-verifyipc-engine-'))
    const seen: unknown[] = []
    const readers = libraryReaders(
      { rekordbox: () => '', engine: () => dir, traktor: () => '' },
      {
        realPath,
        bootVolume: () => 'Macintosh HD',
        openEngine: () => ({ close: () => {} }) as never,
        checkEngine: (_db, _dir, list) => {
          seen.push(...list)
          return list.map(() => ({ place: 'engine', state: 'ok', detail: { key: 'engineOk' } }))
        },
      },
    )

    await readers.readEngine([entry({ reanalyse: true }), entry()])

    expect(seen.map((e) => (e as { reanalysed?: boolean }).reanalysed)).toEqual([true, false])
  })

  // Only the size the write expected tells a row the DJ left stale from one a write missed.
  it('hands the Engine check the size a rewrite in place expected the row to hold', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'surco-verifyipc-engine-'))
    const seen: unknown[] = []
    const readers = libraryReaders(
      { rekordbox: () => '', engine: () => dir, traktor: () => '' },
      {
        realPath,
        bootVolume: () => 'Macintosh HD',
        openEngine: () => ({ close: () => {} }) as never,
        checkEngine: (_db, _dir, list) => {
          seen.push(...list)
          return list.map(() => ({ place: 'engine', state: 'ok', detail: { key: 'engineOk' } }))
        },
      },
    )

    const names = { title: { from: 'Old', to: 'New' } }
    await readers.readEngine([entry({ fromBytes: 100, names }), entry()])

    expect(seen.map((e) => (e as { fromBytes?: number }).fromBytes)).toEqual([100, undefined])
    expect(seen.map((e) => (e as { names?: unknown }).names)).toEqual([names, undefined])
  })
})

const VIRTUALDJ_FROM = '/Music/Serato Pruebas/Pray.mp3'

function virtualdjLibrary() {
  const base = mkdtempSync(join(tmpdir(), 'surco-verifyipc-vdj-'))
  cpSync(join(__dirname, 'virtualdjFixtures'), join(base, 'VirtualDJ'), { recursive: true })
  mkdirSync(join(base, 'Volumes'))
  const to = join(base, 'Pray.aiff')
  writeFileSync(to, 'aiffdata')
  const roots = () => virtualdjLibraryRoots(join(base, 'VirtualDJ'), join(base, 'Volumes'))
  return { base, roots, to }
}

describe('VirtualDJ in the checks', () => {
  it('takes the lists that held the source from the VirtualDJ in play, before anything writes', async () => {
    const lib = virtualdjLibrary()
    const before = await snapshotLibraries(
      VIRTUALDJ_FROM,
      { rekordbox: '', engine: '', virtualdj: lib.roots() },
      realPath,
    )
    expect(before).toEqual({
      virtualdj: {
        lists: [
          { id: 'Carpeta/Dentro', name: 'Dentro' },
          { id: 'Surco prueba', name: 'Surco prueba' },
        ],
      },
    })
  })

  it('reads VirtualDJ at the roots it is handed, against the size of the written file', async () => {
    const lib = virtualdjLibrary()
    const before = await snapshotLibraries(
      VIRTUALDJ_FROM,
      { rekordbox: '', engine: '', virtualdj: lib.roots() },
      realPath,
    )
    await repointVirtualdjTracks([{ from: VIRTUALDJ_FROM, to: lib.to }], {
      backupDir: join(lib.base, 'virtualdj-backups'),
      roots: lib.roots,
      virtualdjOpen: async () => false,
      lengthOf: async () => 400,
    })
    const readers = libraryReaders(
      { rekordbox: () => '', engine: () => '', traktor: () => '', virtualdj: lib.roots },
      { realPath, bootVolume: () => 'Macintosh HD' },
    )
    expect(
      await readers.readVirtualdj([
        entry({ from: VIRTUALDJ_FROM, to: lib.to, virtualdj: before.virtualdj }),
      ]),
    ).toEqual([
      {
        place: 'virtualdj',
        state: 'ok',
        detail: { key: 'virtualdjOk', params: { format: 'AIFF' } },
      },
    ])
  })

  it('reads a VirtualDJ with no database as unreadable', async () => {
    const readers = libraryReaders(
      { rekordbox: () => '', engine: () => '', traktor: () => '' },
      { realPath, bootVolume: () => 'Macintosh HD' },
    )
    expect(await readers.readVirtualdj([entry()])).toBe('unreadable')
  })
})

describe('snapshotLibraries', () => {
  it('takes the source row from the libraries in play and closes them', async () => {
    const path = collection()
    OPENED.length = 0
    const before = await snapshotLibraries(FROM, { rekordbox: path, engine: '' }, realPath)

    expect(before).toEqual({
      rekordbox: {
        id: '100',
        analysisDataPath: '',
        analysed: 0,
      },
    })
    expect(OPENED).toEqual([{ path, readonly: true, rawKey: true, closed: true }])
  })

  // A conversion must never fail because a library could not be read before it.
  it('never rejects: a library it cannot open is unreadable', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'surco-verifyipc-broken-'))
    mkdirSync(join(dir, 'Database2', 'm.db'), { recursive: true })
    const garbage = join(dir, 'master.db')
    writeFileSync(garbage, 'not a database either')

    const before = await snapshotLibraries(FROM, { rekordbox: garbage, engine: dir }, realPath)

    expect(before).toEqual({ rekordbox: 'unreadable', engine: 'unreadable' })
  })
})

describe('libraryRequeue', () => {
  const queues = (holds = (_from: string) => false) => ({
    rekordbox: { enqueue: vi.fn(), apply: vi.fn(), at: () => '/c/master.db', holds },
    engine: { enqueue: vi.fn(), apply: vi.fn(), at: () => '', holds },
    traktor: {
      enqueue: vi.fn<(ops: [], patches: QueuedNmlPatch[]) => void>(),
      apply: vi.fn(),
      at: () => '/t/collection.nml',
      holds,
    },
    virtualdj: { enqueue: vi.fn(), apply: vi.fn(), at: () => '', holds },
    serato: { enqueue: vi.fn(), apply: vi.fn(), at: () => '', holds },
  })

  // The run's repoint still queued carries its tags, artwork, grid or stars: a bare move by
  // the same source would replace it, and the apply would leave them out.
  it.each(['rekordbox', 'engine', 'traktor'] as const)(
    'leaves a %s repoint already queued for the source as it is and only applies',
    (place) => {
      const holds = vi.fn((_from: string) => true)
      const q = queues(holds)
      const patch = { volume: 'HD', dir: '/:M/:', file: 'a.aiff', newFile: 'a.wav' }

      libraryRequeue(q)(place, entry({ traktorPatch: patch }))

      expect(q[place].enqueue).not.toHaveBeenCalled()
      expect(q[place].apply).toHaveBeenCalledOnce()
      expect(holds).toHaveBeenCalledWith(place === 'traktor' ? 'HD\0/:M/:\0a.aiff' : FROM)
    },
  )

  // Still on the old file, the first repoint never touched the row, and its cue shift went
  // with it: handed again, the move carries the same shift, and nothing else.
  it('hands rekordbox and Engine the move with the original cue shift', () => {
    const q = queues()
    const requeue = libraryRequeue(q)

    expect(requeue('rekordbox', entry({ cueShiftMs: 25 }))).toBe(false)
    expect(requeue('engine', entry())).toBe(true)

    expect(q.rekordbox.enqueue).toHaveBeenCalledWith(
      [],
      [{ from: FROM, to: TO, audio: { cueShiftMs: 25 } }],
    )
    expect(q.engine.enqueue).toHaveBeenCalledWith([], [{ from: FROM, to: TO }])
    expect(q.rekordbox.apply).toHaveBeenCalledOnce()
  })

  // Engine's row also never moved, so its cues still wait for the cut: the retry is the
  // only write that can still bring it, once, along with the move.
  it('hands Engine the move with the cut its cues still wait for', () => {
    const q = queues()
    const shift = { trimmedMs: 1900, sampleRateHz: 48000 }

    libraryRequeue(q)('engine', entry({ cueShiftMs: -1900, engineShift: shift }))

    expect(q.engine.enqueue).toHaveBeenCalledWith(
      [],
      [{ from: FROM, to: TO, audio: { cueShiftMs: -1900 }, engineShift: shift }],
    )
  })

  // By the retry the editor already holds the saved stars as the ones it loaded, so no later
  // save hands them again: left out here, a write that failed once lost them for good.
  it('hands Engine the move with the stars the DJ changed, zero included', () => {
    const q = queues()

    libraryRequeue(q)('engine', entry({ to: FROM, fromBytes: 100, engineRating: 0 }))

    expect(q.engine.enqueue).toHaveBeenCalledWith(
      [],
      [{ from: FROM, to: FROM, fromBytes: 100, engineRating: 0 }],
    )
  })

  // A retry is the only write that still reaches a row left on the old file: without the
  // re-analysis it would land the old file's grid and overview on another recording.
  it('hands Engine the move with the re-analysis a replacement of another recording owes', () => {
    const q = queues()

    libraryRequeue(q)('engine', entry({ reanalyse: true }))

    expect(q.engine.enqueue).toHaveBeenCalledWith([], [{ from: FROM, to: TO, reanalyse: true }])
  })

  // Rewritten in place, the row is found by the path it still has: only the size it still
  // records says the cut is owed, so the retry has to carry it.
  it('hands Engine a rewrite in place with the size that says its cut is owed', () => {
    const q = queues()
    const shift = { trimmedMs: 1900 }

    libraryRequeue(q)('engine', entry({ to: FROM, engineShift: shift, fromBytes: 100 }))

    expect(q.engine.enqueue).toHaveBeenCalledWith(
      [],
      [{ from: FROM, to: FROM, engineShift: shift, fromBytes: 100 }],
    )
  })

  // Another master of the track: without the snap the retried move leaves every cue near its
  // beat but off it once rekordbox draws the new grid, and nothing says so.
  it('hands rekordbox the move with the snap to the new grid another master owes its cues', () => {
    const q = queues()

    libraryRequeue(q)('rekordbox', entry({ cueShiftMs: 25, snapToGrid: true }))

    expect(q.rekordbox.enqueue).toHaveBeenCalledWith(
      [],
      [{ from: FROM, to: TO, audio: { cueShiftMs: 25 }, snapToGrid: true }],
    )
  })

  // The tags of the review go into rekordbox with the move and nowhere else: its check does
  // not read them, so a retried move without them left the row with the old label and year
  // and nothing said so. The other programs take their names on their own.
  it('hands rekordbox the tags the first move carried, and no other program', () => {
    const q = queues()
    const meta = {
      title: 'New',
      artist: 'A',
      album: 'B',
      albumArtist: 'A',
      genre: 'House',
      label: 'L',
      remixer: '',
      comment: '',
      year: '2026',
      trackNumber: '1',
      discNumber: '1',
    }

    libraryRequeue(q)('rekordbox', entry({ meta }))
    libraryRequeue(q)('engine', entry({ meta }))

    expect(q.rekordbox.enqueue).toHaveBeenCalledWith([], [{ from: FROM, to: TO, meta }])
    expect(q.engine.enqueue).toHaveBeenCalledWith([], [{ from: FROM, to: TO }])
  })

  // VirtualDJ writes the names fixed in the review with the move: a retried move without them
  // left the old title on the song, and VirtualDJ's check does not read names.
  it('hands VirtualDJ the move with the names fixed in the review', () => {
    const q = queues()
    const names = { title: { from: 'Old', to: 'New' } }

    libraryRequeue(q)('virtualdj', entry({ names }))

    expect(q.virtualdj.enqueue).toHaveBeenCalledWith([], [{ from: FROM, to: TO, names }])
  })

  it('hands Traktor the rename and its cue shift, without cue tree, grid or stars', () => {
    const q = queues()
    const patch = {
      volume: 'HD',
      dir: '/:M/:',
      file: 'a.aiff',
      newFile: 'a.wav',
      cueTree: new Uint8Array([1, 2]),
      cueShift: { shiftMs: 25, maxMs: 50 },
      bpm: 128,
      ranking: 255,
    }

    libraryRequeue(q)('traktor', entry({ traktorPatch: patch }))

    const [, [queued]] = q.traktor.enqueue.mock.calls[0]
    expect(queued.patch).toEqual({
      volume: 'HD',
      dir: '/:M/:',
      file: 'a.aiff',
      newFile: 'a.wav',
      cueShift: { shiftMs: 25, maxMs: 50 },
    })
  })

  // A title fixed in the review and a patch the queue dropped: moved without the name, the
  // entry reads as holding the old one and no later retry finds it on the source to fix it.
  it('hands Traktor the names fixed in the review with the move', () => {
    const q = queues()
    const tags = { title: { from: 'Old', to: 'New' } }
    const patch = { volume: 'HD', dir: '/:M/:', file: 'a.aiff', newFile: 'a.wav', tags }

    libraryRequeue(q)('traktor', entry({ traktorPatch: patch }))

    const [, [queued]] = q.traktor.enqueue.mock.calls[0]
    expect(queued.patch.tags).toEqual(tags)
  })

  // "Check again" after a replace the collection did not take yet: handed back as a plain
  // patch, it could never move the entry, so the old file would be kept forever and the
  // retry would look like it did something.
  it('hands Traktor a replace back as a move of the whole entry', () => {
    const q = queues()
    const replace = {
      volume: 'Macintosh HD',
      dir: '/:Musica/:',
      file: 'uno.mp3',
      relocates: true as const,
      outputVolume: 'Macintosh HD',
      outputDir: '/:Nueva/:',
      outputFile: 'uno.aiff',
    }

    libraryRequeue(q)('traktor', entry({ traktorPatch: replace }))

    const [, [queued]] = q.traktor.enqueue.mock.calls[0]
    const moved = applyPatches(
      '<NML VERSION="19"><COLLECTION ENTRIES="1"><ENTRY TITLE="Uno"><LOCATION DIR="/:Musica/:" FILE="uno.mp3" VOLUME="Macintosh HD"></LOCATION></ENTRY></COLLECTION></NML>',
      [nmlPatchOf(queued)],
      () => true,
    )
    expect(moved).toContain('DIR="/:Nueva/:" FILE="uno.aiff"')
  })

  describe('on a Traktor collection', () => {
    const entryAt = (file: string, start: number) =>
      `<ENTRY TITLE="Uno"><LOCATION DIR="/:Musica/:" FILE="${file}" VOLUME="Macintosh HD"></LOCATION>` +
      `<CUE_V2 NAME="Mine" DISPL_ORDER="0" TYPE="0" START="${start}" LEN="0" REPEATS="-1" HOTCUE="0"></CUE_V2></ENTRY>`
    const nml = (...entries: string[]) =>
      `<NML VERSION="19"><COLLECTION ENTRIES="${entries.length}">${entries.join('')}</COLLECTION></NML>`
    const retry = () => {
      const q = queues()
      libraryRequeue(q)(
        'traktor',
        entry({
          traktorPatch: {
            volume: 'Macintosh HD',
            dir: '/:Musica/:',
            file: 'uno.aiff',
            newFile: 'uno.flac',
            cueShift: { shiftMs: -51 },
            outputVolume: 'Macintosh HD',
            outputDir: '/:Musica/:',
            outputFile: 'uno.flac',
          },
        }),
      )
      const [, [queued]] = q.traktor.enqueue.mock.calls[0]
      return nmlPatchOf(queued)
    }
    const onDisk = () => true

    it('a free name moves the entry and shifts its cues exactly once', () => {
      const once = applyPatches(nml(entryAt('uno.aiff', 1000)), [retry()], onDisk)
      expect(once).toContain('FILE="uno.flac"')
      expect(once).not.toContain('START="1000"')

      expect(applyPatches(once, [retry()], onDisk)).toBe(once)
    })

    // The Retry the DJ clicks after a write that failed: what it writes has to be what the
    // first write would have, cue for cue and in the playlist that names the entry.
    it('a retry places the cues and the playlist key where the first write would have', () => {
      const cue = (name: string, start: string, hot: number) =>
        `<CUE_V2 NAME="${name}" DISPL_ORDER="0" TYPE="0" START="${start}" LEN="0.000000" REPEATS="-1" HOTCUE="${hot}"></CUE_V2>`
      const collection =
        '<NML VERSION="19"><COLLECTION ENTRIES="1"><ENTRY TITLE="Uno">' +
        '<LOCATION DIR="/:Musica/:" FILE="uno.aiff" VOLUME="Macintosh HD"></LOCATION>' +
        `${cue('Drop', '2000.000000', 1)}${cue('Break', '5000.000000', 2)}</ENTRY></COLLECTION>` +
        '<PLAYLISTS><NODE TYPE="FOLDER" NAME="$ROOT"><SUBNODES COUNT="1"><NODE TYPE="PLAYLIST" NAME="Set">' +
        '<PLAYLIST ENTRIES="1" TYPE="LIST" UUID="u1"><ENTRY><PRIMARYKEY TYPE="TRACK" KEY="Macintosh HD/:Musica/:uno.aiff"></PRIMARYKEY></ENTRY>' +
        '</PLAYLIST></NODE></SUBNODES></NODE></PLAYLISTS></NML>'
      const conversion = {
        volume: 'Macintosh HD',
        dir: '/:Musica/:',
        file: 'uno.aiff',
        newFile: 'uno.mp3',
        cueTree: buildTraktorTree([
          traktorCue('Drop', 0, 2051.18, 1),
          traktorCue('Break', 0, 5051.18, 2),
        ]),
        cueShift: { shiftMs: -51.18 },
        outputVolume: 'Macintosh HD',
        outputDir: '/:Musica/:',
        outputFile: 'uno.mp3',
      }
      const q = queues()
      libraryRequeue(q)('traktor', entry({ traktorPatch: conversion }))
      const [, [queued]] = q.traktor.enqueue.mock.calls[0]
      const placed = (nml: string) => [
        ...[...nml.matchAll(/HOTCUE="(\d+)"/g)].map((m) => m[1]),
        ...[...nml.matchAll(/START="([^"]*)"/g)].map((m) => Number(m[1]).toFixed(3)),
        ...[...nml.matchAll(/KEY="([^"]*)"/g)].map((m) => m[1]),
        ...[...nml.matchAll(/FILE="([^"]*)"/g)].map((m) => m[1]),
      ]

      const first = applyPatches(collection, [conversion], onDisk)
      const retried = applyPatches(collection, [nmlPatchOf(queued)], onDisk)

      expect(placed(first)).toEqual([
        '1',
        '2',
        '2051.180',
        '5051.180',
        'Macintosh HD/:Musica/:uno.mp3',
        'uno.mp3',
      ])
      expect(placed(retried)).toEqual(placed(first))
    })

    // Another entry already holds the new name: the old one cannot move, and its cues
    // describe the old file, which did not change. Retried again and again, they stay.
    it('a name another entry holds leaves the old entry and its cues alone', () => {
      const before = nml(entryAt('uno.aiff', 1000), entryAt('uno.flac', 2000))
      const once = applyPatches(before, [retry()], onDisk)
      expect(applyPatches(once, [retry()], onDisk)).toBe(before)
      expect(once).toBe(before)
    })
  })

  describe('on a real collection', () => {
    function setupCollection(rowPath: 'from' | 'to', fileType = 12) {
      const dir = mkdtempSync(join(tmpdir(), 'surco-verifyipc-requeue-'))
      const from = join(dir, 'Title.aiff')
      const to = join(dir, 'Title.wav')
      writeFileSync(from, 'aiff')
      writeFileSync(to, 'wav')
      const path = makeRekordbox(join(dir, 'rekordbox'), [
        {
          id: '100',
          path: rowPath === 'from' ? from : to,
          title: 'Title',
          artist: 'Artist',
          fileType,
          cuesMs: [1000, 2000],
        },
      ])
      const q = queues()
      libraryRequeue(q)('rekordbox', entry({ from, to, cueShiftMs: 25 }))
      const [, [item]] = q.rekordbox.enqueue.mock.calls[0]
      const apply = () => repointTracks(path, [{ ...item, realPath, quiet: true }])
      return { path, to, apply }
    }

    it('moves the cues by the shift exactly once', async () => {
      const { path, to, apply } = setupCollection('from')

      await apply()
      expect(rekordboxRow(path, '100')).toMatchObject({ path: to, cuesMs: [1025, 2025] })

      await apply()
      expect(rekordboxRow(path, '100').cuesMs).toEqual([1025, 2025])
    })

    // A row already on the new path with the old type is not found by the old path: the
    // repoint finds nothing to move, and the cues stay.
    it('moves nothing for a row already on the new path', async () => {
      const { path, apply } = setupCollection('to', 12)

      await apply()
      expect(rekordboxRow(path, '100')).toMatchObject({ fileType: 12, cuesMs: [1000, 2000] })
    })
  })
})

// The snapshot is taken as the job starts. What the DJ does in rekordbox while the repoint
// waits for it to close, or before a Retry, is the DJ's work and never the write's: the check
// may only call a cue lost, added or misplaced, or a playlist lost, when the write itself did
// it, which only the write can tell, inside its own transaction.
describe('a rekordbox check after the DJ worked in rekordbox', () => {
  function setupLibrary(opts: { readable?: () => boolean } = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'surco-verifyipc-dj-'))
    const from = join(dir, 'Title.aiff')
    const to = join(dir, 'Title.wav')
    writeFileSync(from, 'aiff')
    writeFileSync(to, 'wav')
    const path = makeRekordbox(join(dir, 'rekordbox'), [
      {
        id: '100',
        path: from,
        title: 'Title',
        artist: 'Artist',
        fileType: 12,
        cuesMs: [1000, 2000],
        playlists: ['77', '78'],
      },
    ])
    sql(
      path,
      `INSERT INTO djmdPlaylist (ID, Seq, Name, Attribute, ParentID, rb_local_deleted)
       VALUES ('77', 1, 'Warmup', 0, 'root', 0), ('78', 2, 'Peak', 0, 'root', 0)`,
    )
    const readers = libraryReaders(
      {
        rekordbox: () => (opts.readable?.() === false ? '' : path),
        engine: () => '',
        traktor: () => '',
      },
      { realPath, bootVolume: () => 'Macintosh HD' },
    )
    const registry = createVerifyRegistry({
      emit: vi.fn<VerifyRegistryDeps['emit']>(),
      ...readers,
      readFile: vi.fn<VerifyRegistryDeps['readFile']>(),
      readMusic: vi.fn<VerifyRegistryDeps['readMusic']>(),
      requeue: vi.fn<VerifyRegistryDeps['requeue']>(() => true),
      exists: vi.fn<VerifyRegistryDeps['exists']>(async () => true),
    })
    const register = async (over: Partial<VerifyEntry> = {}) => {
      const before = await snapshotLibraries(from, { rekordbox: path, engine: '' }, realPath)
      registry.register(
        entry({
          from,
          source: from,
          to,
          rekordbox: before.rekordbox,
          places: new Set(['rekordbox']),
          ...over,
        }),
      )
    }
    const write = async (onWrite?: (db: Db) => void) => {
      const list = [{ from, to, realPath, quiet: true, onWrite }]
      registry.rekordboxWritten(list, await repointTracks(path, list))
    }
    const rekordboxOf = () => registry.get('a')?.checks.find((c) => c.place === 'rekordbox')
    return { path, registry, register, write, rekordboxOf }
  }

  const sql = (path: string, statement: string) => {
    const db = openRekordboxDb(path)
    if (!db) throw new Error('fixture did not open')
    db.prepare(statement).run()
    db.close()
  }
  const MOVE_CUE = `UPDATE djmdCue SET InMsec = 1500 WHERE ID = '100-cue0'`
  const ADD_CUE = `INSERT INTO djmdCue (ID, ContentID, InMsec, Kind, rb_local_deleted)
                   VALUES ('100-cue9', '100', 3000, 0, 0)`
  const DELETE_CUE = `DELETE FROM djmdCue WHERE ID = '100-cue1'`
  const DROP_LINK = `DELETE FROM djmdSongPlaylist WHERE ID = '100-pl1'`
  const moveCue = (path: string) => sql(path, MOVE_CUE)
  const dropLink = (path: string) => sql(path, DROP_LINK)
  const during = (statement: string) => (db: Db) => {
    db.prepare(statement).run()
  }
  const outcome = (rekordbox: 'written' | 'queued') =>
    ({ rekordbox, engine: 'off', traktor: 'off', virtualdj: 'off' }) as const

  it('a cue the DJ moved while the repoint waited in the queue is no false alarm', async () => {
    const t = setupLibrary()
    await t.register()
    await t.registry.afterFlush(outcome('queued'))
    moveCue(t.path)
    await t.write()
    await t.registry.afterQueueApplied('rekordbox', 'written')
    expect(t.rekordboxOf()?.state).toBe('ok')
  })

  it('a playlist the DJ took the track out of while the repoint waited is no false alarm', async () => {
    const t = setupLibrary()
    await t.register()
    await t.registry.afterFlush(outcome('queued'))
    dropLink(t.path)
    await t.write()
    await t.registry.afterQueueApplied('rekordbox', 'written')
    expect(t.rekordboxOf()?.state).toBe('ok')
  })

  it('a cue the DJ moved while the playlists the job asked for waited is no false alarm', async () => {
    const t = setupLibrary()
    await t.register({ playlists: { rekordbox: [{ id: '77', name: 'Warmup' }] } })
    await t.write()
    await t.registry.afterFlush(outcome('written'))
    moveCue(t.path)
    await t.registry.afterTrackOps('rekordbox')
    expect(t.rekordboxOf()?.state).toBe('ok')
  })

  it('cues rekordbox settled on its grid before a Retry are no false alarm', async () => {
    let readable = false
    const t = setupLibrary({ readable: () => readable })
    await t.register()
    await t.write()
    await t.registry.afterFlush(outcome('written'))
    expect(t.rekordboxOf()?.state).toBe('unreadable')
    moveCue(t.path)
    dropLink(t.path)
    readable = true
    await t.registry.retry('a')
    expect(t.rekordboxOf()?.state).toBe('ok')
  })

  it.each([
    ['added', ADD_CUE],
    ['deleted', DELETE_CUE],
  ])('a cue the DJ %s while the repoint waited in the queue is no false alarm', async (_, edit) => {
    const t = setupLibrary()
    await t.register()
    await t.registry.afterFlush(outcome('queued'))
    sql(t.path, edit)
    await t.write()
    await t.registry.afterQueueApplied('rekordbox', 'written')
    expect(t.rekordboxOf()?.state).toBe('ok')
  })

  it.each([
    ['moved', MOVE_CUE],
    ['added', ADD_CUE],
    ['deleted', DELETE_CUE],
    ['took out of a playlist', DROP_LINK],
  ])('a track the DJ %s before a Retry is no false alarm', async (_, edit) => {
    let readable = false
    const t = setupLibrary({ readable: () => readable })
    await t.register()
    await t.write()
    await t.registry.afterFlush(outcome('written'))
    sql(t.path, edit)
    readable = true
    await t.registry.retry('a')
    expect(t.rekordboxOf()?.state).toBe('ok')
  })

  // Between the write and the flush's own check the DJ cannot reach rekordbox's rows, but
  // the check no longer depends on that.
  it('a cue moved after the write and before its check is no false alarm', async () => {
    const t = setupLibrary()
    await t.register()
    await t.write()
    moveCue(t.path)
    await t.registry.afterFlush(outcome('written'))
    expect(t.rekordboxOf()?.state).toBe('ok')
  })

  it('a cue the write itself moved is still caught', async () => {
    const t = setupLibrary()
    await t.register()
    await t.write(during(MOVE_CUE))
    await t.registry.afterFlush(outcome('written'))
    expect(t.rekordboxOf()?.detail.key).toBe('rekordboxCuesMisplaced')
  })

  it('a cue the write itself lost is caught after the queue waited for rekordbox', async () => {
    const t = setupLibrary()
    await t.register()
    await t.registry.afterFlush(outcome('queued'))
    moveCue(t.path)
    await t.write(during(DELETE_CUE))
    await t.registry.afterQueueApplied('rekordbox', 'written')
    expect(t.rekordboxOf()?.detail).toEqual({
      key: 'rekordboxCuesLost',
      params: { before: 2, after: 1 },
    })
  })

  it('a cue the write itself moved is caught after the queue waited for rekordbox', async () => {
    const t = setupLibrary()
    await t.register()
    await t.registry.afterFlush(outcome('queued'))
    await t.write(during(`UPDATE djmdCue SET InMsec = InMsec + 500 WHERE ID = '100-cue1'`))
    await t.registry.afterQueueApplied('rekordbox', 'written')
    expect(t.rekordboxOf()?.detail.key).toBe('rekordboxCuesMisplaced')
  })

  it('what the write itself did is still said on a Retry that only reads again', async () => {
    let readable = false
    const t = setupLibrary({ readable: () => readable })
    await t.register()
    await t.write(during(DROP_LINK))
    await t.registry.afterFlush(outcome('written'))
    readable = true
    await t.registry.retry('a')
    expect(t.rekordboxOf()?.detail).toEqual({
      key: 'rekordboxPlaylistMissing',
      params: { playlist: 'Peak' },
    })
  })

  it('a playlist link the write itself dropped is still caught', async () => {
    const t = setupLibrary()
    await t.register()
    await t.write(during(DROP_LINK))
    await t.registry.afterFlush(outcome('written'))
    expect(t.rekordboxOf()?.detail).toEqual({
      key: 'rekordboxPlaylistMissing',
      params: { playlist: 'Peak' },
    })
  })
})

describe('queueVerification', () => {
  const applied: QueueApply = {
    status: 'applied',
    tracks: 1,
    changes: 0,
    notices: [],
    written: [],
    outcomes: [],
  }
  const setup = () => {
    const afterQueueApplied = vi.fn(
      async (_place: string, _result: unknown, _stillQueued?: boolean) => {},
    )
    const afterQueueWaits = vi.fn(async (_place: string) => {})
    const afterTrackOps = vi.fn(async (_place: string) => {})
    return {
      afterQueueApplied,
      afterQueueWaits,
      afterTrackOps,
      q: queueVerification({ afterQueueApplied, afterQueueWaits, afterTrackOps }),
    }
  }

  it('an apply that repointed is checked as written', () => {
    const { afterQueueApplied, q } = setup()
    q.repointed('rekordbox', [{ written: true }])
    q.settled('rekordbox', applied)
    expect(afterQueueApplied).toHaveBeenCalledWith('rekordbox', 'written')
  })

  // The repoints landed and left the queue; what failed after them was the rest of the
  // queue, and the tracks are read as they are.
  it('repoints that landed before a later refusal are still checked as written', () => {
    const { afterQueueApplied, q } = setup()
    q.repointed('rekordbox', [{ written: true }, { written: false, reason: 'no-match' }])
    q.settled('rekordbox', { status: 'refused', reason: 'rekordbox-running' })
    expect(afterQueueApplied).toHaveBeenCalledWith('rekordbox', 'written')
  })

  it('Traktor carries the facts of its write', () => {
    const { afterQueueApplied, q } = setup()
    const write = { before: new Map([['k', 'a.aiff']]) }
    q.repointed('traktor', [{ written: true }], write)
    q.settled('traktor', applied)
    expect(afterQueueApplied).toHaveBeenCalledWith('traktor', write)
  })

  it('a repoint the program refused stays pending', () => {
    const { afterQueueApplied, afterQueueWaits, q } = setup()
    q.repointed('engine', [{ written: false, reason: 'rekordbox-running' }])
    q.settled('engine', { status: 'refused', reason: 'rekordbox-running' })
    q.settled('engine', { status: 'refused', reason: 'cancelled' })
    q.settled('engine', { status: 'empty' })
    expect(afterQueueApplied).not.toHaveBeenCalled()
    expect(afterQueueWaits.mock.calls).toEqual([['engine'], ['engine']])
  })

  // A refusal or a throw leaves the repoints in the queue for the next apply; a discard
  // takes them away.
  it('a refusal, a throw or a discard is a failed apply, never left pending', () => {
    const { afterQueueApplied, q } = setup()
    q.repointed('rekordbox', [{ written: false, reason: 'backup-failed' }])
    q.settled('rekordbox', { status: 'refused', reason: 'backup-failed' })
    q.settled('engine', 'threw')
    q.discarded('traktor')
    expect(afterQueueApplied.mock.calls).toEqual([
      ['rekordbox', 'failed', true],
      ['engine', 'failed', true],
      ['traktor', 'failed', false],
    ])
  })

  // A retry finds the library there and reads checking; the apply it started finds the
  // program open and waits. The track says so, and is read once the program closes.
  it('a retry while the program is open reads pending, then verified when it closes', async () => {
    const emit = vi.fn<VerifyRegistryDeps['emit']>()
    const readRekordbox = vi
      .fn<VerifyRegistryDeps['readRekordbox']>()
      .mockResolvedValueOnce([
        { place: 'rekordbox', state: 'mismatch', detail: { key: 'rekordboxStillOld' } },
      ])
      .mockResolvedValue([{ place: 'rekordbox', state: 'ok', detail: { key: 'rekordboxOk' } }])
    const registry = createVerifyRegistry({
      emit,
      readRekordbox,
      readEngine: vi.fn<VerifyRegistryDeps['readEngine']>(),
      readTraktor: vi.fn<VerifyRegistryDeps['readTraktor']>(),
      readSerato: vi.fn<VerifyRegistryDeps['readSerato']>(),
      readVirtualdj: vi.fn<VerifyRegistryDeps['readVirtualdj']>(),
      readFile: vi.fn<VerifyRegistryDeps['readFile']>(),
      readMusic: vi.fn<VerifyRegistryDeps['readMusic']>(),
      requeue: vi.fn<VerifyRegistryDeps['requeue']>(() => false),
      exists: vi.fn<VerifyRegistryDeps['exists']>(async () => true),
    })
    const q = queueVerification(registry)
    const rekordboxOf = () => registry.get('a')?.checks.find((c) => c.place === 'rekordbox')
    registry.register(entry())
    await registry.afterFlush({
      rekordbox: 'written',
      engine: 'off',
      traktor: 'off',
      virtualdj: 'off',
    })
    await registry.retry('a')
    expect(rekordboxOf()?.state).toBe('checking')

    q.settled('rekordbox', { status: 'refused', reason: 'cancelled' })
    await vi.waitFor(() => expect(rekordboxOf()?.state).toBe('pending'))
    expect(rekordboxOf()?.detail).toEqual({ key: 'pending', params: { program: 'rekordbox' } })
    expect(emit.mock.lastCall?.[1].checks).toContainEqual(rekordboxOf())

    q.repointed('rekordbox', [{ written: true }])
    q.settled('rekordbox', applied)
    await vi.waitFor(() => expect(registry.get('a')?.status).toBe('ok'))
  })

  // The registry's work runs detached from the queue's own chain: a check that throws is
  // logged, never left as an unhandled rejection.
  it('a check that rejects after an apply is logged, not left unhandled', async () => {
    const { default: log } = await import('electron-log/main')
    const warn = vi.spyOn(log, 'warn').mockImplementation(() => {})
    const afterQueueApplied = vi.fn(async () => {
      throw new Error('boom')
    })
    const q = queueVerification({
      afterQueueApplied,
      afterQueueWaits: vi.fn(async () => {}),
      afterTrackOps: vi.fn(async () => {}),
    })
    q.discarded('rekordbox')
    await vi.waitFor(() => expect(warn).toHaveBeenCalledWith(expect.stringContaining('boom')))
    warn.mockRestore()
  })

  // The playlists and a new row are written by the apply after the flush, with no repoint
  // in the queue: the tracks waiting on them are read once it lands.
  it('an apply with no repoint reads the tracks waiting on their playlists', () => {
    const { afterQueueApplied, afterTrackOps, q } = setup()
    q.settled('rekordbox', applied)
    expect(afterTrackOps).toHaveBeenCalledWith('rekordbox')
    expect(afterQueueApplied).not.toHaveBeenCalled()
  })

  it('an apply that never wrote reads no playlists', () => {
    const { afterTrackOps, q } = setup()
    q.settled('rekordbox', { status: 'refused', reason: 'rekordbox-running' })
    q.settled('rekordbox', { status: 'refused', reason: 'backup-failed' })
    q.settled('rekordbox', 'threw')
    expect(afterTrackOps).not.toHaveBeenCalled()
  })

  it('what one apply repointed is not reported again by the next', () => {
    const { afterQueueApplied, q } = setup()
    q.repointed('rekordbox', [{ written: true }])
    q.settled('rekordbox', applied)
    q.settled('rekordbox', applied)
    expect(afterQueueApplied).toHaveBeenCalledTimes(1)
  })
})

describe('appVerifyRegistry', () => {
  it('reads rekordbox at the path it is handed, after a flush, and emits ok for a repointed row', async () => {
    const path = collection()
    const to = join(mkdtempSync(join(tmpdir(), 'surco-verifyipc-')), 'Title.wav')
    writeFileSync(to, Buffer.alloc(64))
    const db = openRekordboxDb(path)
    db?.prepare(
      'UPDATE djmdContent SET FolderPath = ?, FileNameL = ?, FileType = ?, FileSize = ? WHERE ID = ?',
    ).run(to, 'Title.wav', FILE_TYPES.wav, statSync(to).size, '100')
    db?.close()
    const emit = vi.fn<VerifyRegistryDeps['emit']>()
    const registry = appVerifyRegistry({
      paths: { rekordbox: () => path, engine: () => '', traktor: () => '' },
      queues: {
        rekordbox: { enqueue: vi.fn(), apply: vi.fn(), at: () => path, holds: () => false },
        engine: { enqueue: vi.fn(), apply: vi.fn(), at: () => '', holds: () => false },
        traktor: { enqueue: vi.fn(), apply: vi.fn(), at: () => '', holds: () => false },
        virtualdj: { enqueue: vi.fn(), apply: vi.fn(), at: () => '', holds: () => false },
        serato: { enqueue: vi.fn(), apply: vi.fn(), at: () => '', holds: () => false },
      },
      emit,
      readMusic: vi.fn<VerifyRegistryDeps['readMusic']>(),
      realPath,
      bootVolume: () => 'Macintosh HD',
    })
    registry.register(
      entry({
        to,
        places: new Set(['rekordbox']),
        rekordbox: {
          id: '100',
          analysisDataPath: '',
          analysed: 0,
        },
        size: statSync(to).size,
      } as Partial<VerifyEntry>),
    )

    await registry.afterFlush({
      rekordbox: 'written',
      engine: 'off',
      traktor: 'off',
      virtualdj: 'off',
    })

    expect(emit.mock.lastCall?.[1].status).toBe('ok')
    expect(emit.mock.lastCall?.[1].checks).toContainEqual(
      expect.objectContaining({
        place: 'rekordbox',
        state: 'ok',
        detail: expect.objectContaining({ key: 'rekordboxOk' }),
      }),
    )
  })
})
