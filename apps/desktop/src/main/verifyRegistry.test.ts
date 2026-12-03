import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  type PlaceCheck,
  type Verification,
  type VerifyDetailKey,
  type VerifyPlace,
  verificationStatus,
} from '../shared/verification'
import {
  claimHeldOriginal,
  configureBackupDiscarder,
  configureOriginalKeeper,
  keepOriginal,
  policyKeeper,
} from './originalKeeper'
import type { NmlPatch } from './traktorNml'
import type { LostList } from './traktorPlaylistModel'
import type { FileExpect } from './verifyFile'
import type { MusicExpect } from './verifyMusic'
import {
  createVerifyRegistry,
  traktorPatchKey,
  type VerifyEntry,
  type VerifyRegistryDeps,
} from './verifyRegistry'
import type { TraktorExpect } from './verifyTraktor'

const ok = (place: VerifyPlace, key: VerifyDetailKey): PlaceCheck => ({
  place,
  state: 'ok',
  detail: { key },
})
const libraryOk = (place: 'rekordbox' | 'engine' | 'traktor'): PlaceCheck => ok(place, `${place}Ok`)
const checking = (place: VerifyPlace): PlaceCheck => ({
  place,
  state: 'checking',
  detail: { key: 'checking' },
})
const mismatch = (place: VerifyPlace, key: VerifyDetailKey): PlaceCheck => ({
  place,
  state: 'mismatch',
  detail: { key },
})
const unreadable = (place: VerifyPlace, key: VerifyDetailKey): PlaceCheck => ({
  place,
  state: 'unreadable',
  detail: { key },
})

const fileExpect = (path: string): FileExpect => ({
  path,
  ext: '.wav',
  codec: 'pcm_s16le',
  samplesKept: true,
  trimmedSec: 0,
  tags: {},
  cover: 'untouched',
})

const musicExpect: MusicExpect = {
  pid: 'PID',
  file: '/Music/Title.wav',
  ext: '.wav',
  meta: { title: 'Title', artist: 'Artist', album: 'Album' },
  coverSet: false,
}

const snapshot = { id: '7', analysisDataPath: '/PIONEER/ANLZ0000.DAT', analysed: 105 }

function entry(trackId: string, over: Partial<VerifyEntry> = {}): VerifyEntry {
  const places = over.places ?? new Set<VerifyPlace>(['file', 'rekordbox'])
  const checks = [
    ok('file', 'fileIdentical'),
    ...[...places].filter((p) => p !== 'file' && p !== 'appleMusic').map(checking),
  ]
  return {
    trackId,
    from: `/Music/${trackId}.aiff`,
    source: `/Music/${trackId}.aiff`,
    to: `/Music/${trackId}.wav`,
    samplesKept: true,
    originalKept: false,
    places,
    rekordbox: snapshot,
    file: fileExpect(`/Music/${trackId}.wav`),
    verification: { status: verificationStatus(checks), checks },
    ...over,
  }
}

const mocks = () => ({
  emit: vi.fn<VerifyRegistryDeps['emit']>(),
  readRekordbox: vi.fn<VerifyRegistryDeps['readRekordbox']>(async (list) =>
    list.map(() => libraryOk('rekordbox')),
  ),
  readEngine: vi.fn<VerifyRegistryDeps['readEngine']>(async (list) =>
    list.map(() => libraryOk('engine')),
  ),
  readTraktor: vi.fn<VerifyRegistryDeps['readTraktor']>(async (list) =>
    list.map(() => libraryOk('traktor')),
  ),
  readVirtualdj: vi.fn<VerifyRegistryDeps['readVirtualdj']>(async (list) =>
    list.map(() => ok('virtualdj', 'virtualdjOk')),
  ),
  readSerato: vi.fn<VerifyRegistryDeps['readSerato']>(async (list) =>
    list.map(() => ok('serato', 'seratoOk')),
  ),
  readFile: vi.fn<VerifyRegistryDeps['readFile']>(async () => ok('file', 'fileIdentical')),
  readMusic: vi.fn<VerifyRegistryDeps['readMusic']>(async () => ok('appleMusic', 'musicOne')),
  requeue: vi.fn<VerifyRegistryDeps['requeue']>(() => true),
  exists: vi.fn<VerifyRegistryDeps['exists']>(async () => true),
  pathKey: vi.fn<NonNullable<VerifyRegistryDeps['pathKey']>>((p) => p.normalize('NFC')),
})

function setup(over: Partial<ReturnType<typeof mocks>> = {}) {
  const deps = { ...mocks(), ...over }
  return { deps, registry: createVerifyRegistry(deps) }
}

const written = {
  rekordbox: 'written',
  engine: 'written',
  traktor: 'off',
  virtualdj: 'off',
} as const

const stateOf = (v: Verification | undefined, place: VerifyPlace) =>
  v?.checks.find((c) => c.place === place)?.state

describe('verify registry', () => {
  // Serato follows a replacement only through its queue, applied once Serato is closed. Called
  // checked before that, the conversion let the retire flow ask too early, find Serato still
  // on the old file and keep the superseded original for good.
  describe('Serato', () => {
    const seratoOnly = () => entry('a', { places: new Set(['file']), rekordbox: undefined })
    const flushed = { ...written, rekordbox: 'off', engine: 'off' } as const

    // With Serato closed the queue applies on the next turn: saying it waits for Serato to
    // close, even for a moment, would be untrue. Only an apply that finds Serato open says so.
    it('checks a track whose move Serato queued, says pending only once Serato is found open, and reads Serato back once that queue applies', async () => {
      const { deps, registry } = setup()
      registry.register(seratoOnly())
      await registry.afterFlush({ ...flushed, seratoMoved: ['/Music/a.wav'] })
      expect(registry.get('a')?.status).toBe('checking')
      expect(stateOf(registry.get('a'), 'serato')).toBe('checking')
      await registry.afterQueueWaits('serato')
      expect(registry.get('a')?.status).toBe('pending')
      expect(stateOf(registry.get('a'), 'serato')).toBe('pending')
      await registry.afterQueueApplied('serato', 'written')
      expect(deps.readSerato.mock.calls.map((c) => c[0].map((e) => e.trackId))).toEqual([['a']])
      expect(registry.get('a')).toEqual({
        status: 'ok',
        checks: [ok('file', 'fileIdentical'), ok('serato', 'seratoOk')],
      })
    })

    it('never leaves a track pending on a Serato queue the DJ discarded', async () => {
      const { deps, registry } = setup()
      registry.register(seratoOnly())
      await registry.afterFlush({ ...flushed, seratoMoved: ['/Music/a.wav'] })
      await registry.afterQueueApplied('serato', 'failed')
      expect(deps.readSerato).not.toHaveBeenCalled()
      expect(stateOf(registry.get('a'), 'serato')).toBe('unreadable')
      expect(registry.get('a')?.status).not.toBe('pending')
    })

    // The old entry's results are never sent, so reading Serato for it is wasted work, and it
    // would stay held on the queue for as long as the registry lives.
    it('lets go of a track converted again while its Serato move waited', async () => {
      const { deps, registry } = setup()
      registry.register(seratoOnly())
      await registry.afterFlush({ ...flushed, seratoMoved: ['/Music/a.wav'] })
      registry.register(seratoOnly())
      await registry.afterQueueApplied('serato', 'written')
      expect(deps.readSerato).not.toHaveBeenCalled()
    })

    it('leaves a track Serato does not move as it was, with no Serato line', async () => {
      const { deps, registry } = setup()
      registry.register(seratoOnly())
      await registry.afterFlush(flushed)
      expect(registry.get('a')).toEqual({ status: 'ok', checks: [ok('file', 'fileIdentical')] })
      expect(deps.readSerato).not.toHaveBeenCalled()
    })

    it('hands Serato the move again on a retry when it is still on the old file', async () => {
      const { deps, registry } = setup({
        readSerato: vi.fn<VerifyRegistryDeps['readSerato']>(async (list) =>
          list.map(() => mismatch('serato', 'seratoStillOld')),
        ),
      })
      registry.register(seratoOnly())
      await registry.afterFlush({ ...flushed, seratoMoved: ['/Music/a.wav'] })
      await registry.afterQueueApplied('serato', 'written')
      expect(stateOf(registry.get('a'), 'serato')).toBe('mismatch')
      await registry.retry('a')
      expect(deps.requeue).toHaveBeenCalledWith('serato', expect.objectContaining({ trackId: 'a' }))
    })
  })

  it('reads nothing back for the tracks a flush adds to Engine DJ or Serato, since only marking them uses those adds', async () => {
    const { deps, registry } = setup()
    registry.register(
      entry('a', {
        places: new Set(['file', 'engine', 'serato']),
        rekordbox: undefined,
        engine: 'absent',
      }),
    )
    await registry.afterFlush({
      ...written,
      rekordbox: 'off',
      added: { engine: ['/Music/a.wav'], serato: ['/Music/a.wav'] },
    })
    await registry.afterTrackOps('engine')
    await registry.afterTrackOps('serato')
    expect(deps.readEngine).not.toHaveBeenCalled()
    expect(deps.readSerato).not.toHaveBeenCalled()
    expect(stateOf(registry.get('a'), 'engine')).toBeUndefined()
  })

  it('reads back a song added to VirtualDJ with no lists picked, once its queue added it', async () => {
    const { deps, registry } = setup()
    registry.register(
      entry('a', {
        places: new Set(['file', 'virtualdj']),
        rekordbox: undefined,
        virtualdj: 'absent',
      }),
    )
    await registry.afterFlush({
      ...written,
      rekordbox: 'off',
      engine: 'off',
      virtualdj: 'queued',
      added: { virtualdj: ['/Music/a.wav'] },
    })
    expect(stateOf(registry.get('a'), 'virtualdj')).toBe('pending')
    await registry.afterTrackOps('virtualdj')
    expect(deps.readVirtualdj.mock.calls.map((c) => c[0].map((e) => e.trackId))).toEqual([['a']])
    expect(stateOf(registry.get('a'), 'virtualdj')).toBe('ok')
  })

  it('reads VirtualDJ back once its queue moved the song, and says it waits while VirtualDJ is open', async () => {
    const { deps, registry } = setup()
    registry.register(
      entry('a', {
        places: new Set(['file', 'virtualdj']),
        rekordbox: undefined,
        virtualdj: { lists: [{ id: 'Sets', name: 'Sets' }] },
      }),
    )
    registry.register(
      entry('b', {
        places: new Set(['file', 'virtualdj']),
        rekordbox: undefined,
        virtualdj: 'absent',
      }),
    )
    await registry.afterFlush({ ...written, rekordbox: 'off', engine: 'off', virtualdj: 'queued' })
    expect(stateOf(registry.get('a'), 'virtualdj')).toBe('pending')
    expect(stateOf(registry.get('b'), 'virtualdj')).toBeUndefined()
    await registry.afterQueueApplied('virtualdj', 'written')
    expect(deps.readVirtualdj.mock.calls.map((c) => c[0].map((e) => e.trackId))).toEqual([['a']])
    expect(registry.get('a')).toEqual({
      status: 'ok',
      checks: [ok('file', 'fileIdentical'), ok('virtualdj', 'virtualdjOk')],
    })
  })

  it('after a written flush each registered track gets its library checks and one emit', async () => {
    const { deps, registry } = setup()
    registry.register(entry('a'))
    registry.register(
      entry('b', {
        places: new Set(['file', 'rekordbox', 'engine']),
        engine: { id: 1, quickCues: 'q', beatData: 'b', loops: 'l' },
      }),
    )

    await registry.afterFlush(written)

    // One read-only pass per library for the whole batch, not one per track.
    expect(deps.readRekordbox).toHaveBeenCalledTimes(1)
    expect(deps.readRekordbox.mock.calls[0][0].map((e) => e.trackId)).toEqual(['a', 'b'])
    expect(deps.readEngine.mock.calls[0][0].map((e) => e.trackId)).toEqual(['b'])
    expect(deps.emit).toHaveBeenCalledTimes(2)
    expect(deps.emit).toHaveBeenCalledWith('a', {
      status: 'ok',
      checks: [ok('file', 'fileIdentical'), libraryOk('rekordbox')],
      seq: 1,
    })
    expect(registry.get('b')).toEqual({
      status: 'ok',
      checks: [ok('file', 'fileIdentical'), libraryOk('rekordbox'), libraryOk('engine')],
    })
  })

  it('a queued rekordbox flush marks rekordbox pending, not mismatch', async () => {
    const { deps, registry } = setup()
    registry.register(entry('a'))

    await registry.afterFlush({ ...written, rekordbox: 'queued' })

    // Nothing has been written yet, so reading the collection now would see the old file.
    expect(deps.readRekordbox).not.toHaveBeenCalled()
    expect(registry.get('a')).toEqual({
      status: 'pending',
      checks: [
        ok('file', 'fileIdentical'),
        {
          place: 'rekordbox',
          state: 'pending',
          detail: { key: 'pending', params: { program: 'rekordbox' } },
        },
      ],
    })
    expect(deps.emit).toHaveBeenCalledTimes(1)
  })

  it('applying the rekordbox queue re-checks only the tracks pending there', async () => {
    const { deps, registry } = setup()
    deps.readRekordbox.mockResolvedValueOnce([mismatch('rekordbox', 'rekordboxStillOld')])
    registry.register(entry('wrong'))
    await registry.afterFlush(written)
    registry.register(entry('held'))
    registry.register(
      entry('engine-held', {
        places: new Set(['file', 'engine']),
        rekordbox: undefined,
        engine: { id: 2, quickCues: 'q', beatData: 'b', loops: 'l' },
      }),
    )
    await registry.afterFlush({ ...written, rekordbox: 'queued', engine: 'queued' })
    deps.readRekordbox.mockClear()
    deps.emit.mockClear()

    await registry.afterQueueApplied('rekordbox', 'written')

    expect(deps.readRekordbox).toHaveBeenCalledTimes(1)
    expect(deps.readRekordbox.mock.calls[0][0].map((e) => e.trackId)).toEqual(['held'])
    expect(deps.emit).toHaveBeenCalledTimes(1)
    expect(stateOf(registry.get('held'), 'rekordbox')).toBe('ok')
    expect(registry.get('held')?.status).toBe('ok')
    expect(stateOf(registry.get('engine-held'), 'engine')).toBe('pending')
  })

  it('a place the job never touched is never listed', async () => {
    const { deps, registry } = setup()
    // rekordbox had no row for the source: the repoint had nothing to move.
    registry.register(
      entry('a', {
        places: new Set(['file', 'rekordbox', 'engine']),
        rekordbox: 'absent',
        engine: 'absent',
      }),
    )
    registry.register(entry('b', { places: new Set(['file']) }))

    await registry.afterFlush(written)

    expect(deps.readRekordbox).not.toHaveBeenCalled()
    expect(deps.readEngine).not.toHaveBeenCalled()
    expect(registry.get('a')).toEqual({ status: 'ok', checks: [ok('file', 'fileIdentical')] })
    expect(registry.get('b')).toEqual({ status: 'ok', checks: [ok('file', 'fileIdentical')] })
  })

  describe('a track the job asked to put in playlists', () => {
    const house = [{ id: 'p1', name: 'House' }]
    const added = (trackId: string) =>
      entry(trackId, { rekordbox: 'absent', playlists: { rekordbox: house } })

    // The flush only moves rows; the playlists (and a row for a track rekordbox never had)
    // are written by the queue apply right after. Read now, a new track would read missing.
    it('waits for the queue apply after a written flush, still checking', async () => {
      const { deps, registry } = setup()
      registry.register(added('a'))

      await registry.afterFlush(written)

      expect(deps.readRekordbox).not.toHaveBeenCalled()
      expect(stateOf(registry.get('a'), 'rekordbox')).toBe('checking')
    })

    it('is read once the track ops apply, though rekordbox never had the source', async () => {
      const { deps, registry } = setup()
      registry.register(added('a'))
      registry.register(entry('moved'))
      await registry.afterFlush(written)
      deps.readRekordbox.mockClear()

      await registry.afterTrackOps('rekordbox')

      expect(deps.readRekordbox.mock.calls[0][0].map((e) => e.trackId)).toEqual(['a'])
      expect(registry.get('a')?.status).toBe('ok')
    })

    it('waits for rekordbox to close when the flush found it open', async () => {
      const { deps, registry } = setup()
      registry.register(added('a'))

      await registry.afterFlush({ ...written, rekordbox: 'queued' })

      expect(deps.readRekordbox).not.toHaveBeenCalled()
      expect(stateOf(registry.get('a'), 'rekordbox')).toBe('pending')
    })

    it('reads pending when the apply that follows finds rekordbox open', async () => {
      const { registry } = setup()
      registry.register(added('a'))
      await registry.afterFlush(written)

      await registry.afterQueueWaits('rekordbox')

      expect(stateOf(registry.get('a'), 'rekordbox')).toBe('pending')
    })

    it('reads unreadable when the flush failed, so the retry can read it again', async () => {
      const { deps, registry } = setup()
      registry.register(added('a'))

      await registry.afterFlush({ ...written, rekordbox: 'failed' })

      expect(deps.readRekordbox).not.toHaveBeenCalled()
      expect(stateOf(registry.get('a'), 'rekordbox')).toBe('unreadable')
    })

    describe('in Engine DJ', () => {
      const engineEntry = (trackId: string, over: Partial<VerifyEntry> = {}) =>
        entry(trackId, {
          places: new Set(['file', 'engine']),
          rekordbox: undefined,
          engine: 'absent',
          playlists: { engine: house },
          ...over,
        })

      it('a track Engine never had waits for the track ops, then is read', async () => {
        const { deps, registry } = setup()
        registry.register(engineEntry('a'))

        await registry.afterFlush(written)
        expect(deps.readEngine).not.toHaveBeenCalled()
        expect(stateOf(registry.get('a'), 'engine')).toBe('checking')

        await registry.afterTrackOps('engine')
        expect(deps.readEngine.mock.calls[0][0].map((e) => e.trackId)).toEqual(['a'])
        expect(registry.get('a')?.status).toBe('ok')
      })

      // The Engine DJ step wrote the row during the job, but the playlists come with the
      // queue apply: read at the flush, the row would not be in them yet.
      it('a row the job wrote itself still waits for its playlists', async () => {
        const { deps, registry } = setup()
        registry.register(engineEntry('a', { engineStep: true }))

        await registry.afterFlush(written)
        expect(deps.readEngine).not.toHaveBeenCalled()

        await registry.afterTrackOps('engine')
        expect(deps.readEngine).toHaveBeenCalledTimes(1)
      })

      it('waits for Engine DJ to close when the flush found it open', async () => {
        const { deps, registry } = setup()
        registry.register(engineEntry('a', { engineStep: true }))

        await registry.afterFlush({ ...written, engine: 'queued' })

        expect(deps.readEngine).not.toHaveBeenCalled()
        expect(stateOf(registry.get('a'), 'engine')).toBe('pending')
      })
    })

    describe('in Traktor', () => {
      const p: NmlPatch = { volume: 'HD', dir: '/:M/:', file: 'a.aiff', newFile: 'a.wav' }
      const traktorEntry = (trackId: string) =>
        entry(trackId, {
          places: new Set(['file', 'traktor']),
          rekordbox: undefined,
          traktorPatch: p,
          playlists: { traktor: house },
        })
      // The write read the collection and found no entry for the track.
      const noEntry = {
        ...written,
        traktor: { before: new Map([[traktorPatchKey(p), null]]) },
      }

      // The write's facts are taken at the flush: read only after the apply, the check
      // still knows Traktor had no entry, and holds the new one to the playlists.
      it('a track Traktor never had waits for the track ops, and keeps what the write found', async () => {
        const { deps, registry } = setup()
        registry.register(traktorEntry('a'))

        await registry.afterFlush(noEntry)
        expect(deps.readTraktor).not.toHaveBeenCalled()
        expect(stateOf(registry.get('a'), 'traktor')).toBe('checking')

        await registry.afterTrackOps('traktor')
        expect(deps.readTraktor.mock.calls[0][0]).toEqual([
          expect.objectContaining({ before: null, to: '/Music/a.wav', playlists: house }),
        ])
        expect(registry.get('a')?.status).toBe('ok')
      })

      it('waits for Traktor to close when the flush found it open', async () => {
        const { deps, registry } = setup()
        registry.register(traktorEntry('a'))

        await registry.afterFlush({ ...written, traktor: 'queued' })

        expect(deps.readTraktor).not.toHaveBeenCalled()
        expect(stateOf(registry.get('a'), 'traktor')).toBe('pending')
      })
    })

    it('a track with no playlists is not re-read by the track ops', async () => {
      const { deps, registry } = setup()
      registry.register(entry('moved'))
      await registry.afterFlush(written)
      deps.readRekordbox.mockClear()

      await registry.afterTrackOps('rekordbox')

      expect(deps.readRekordbox).not.toHaveBeenCalled()
    })
  })

  it('a library switched off at flush time is not listed', async () => {
    const { registry } = setup()
    registry.register(entry('a'))

    await registry.afterFlush({ ...written, rekordbox: 'off' })

    expect(registry.get('a')).toEqual({ status: 'ok', checks: [ok('file', 'fileIdentical')] })
  })

  it('a collection that cannot be opened reports every track unreadable, never skipped', async () => {
    const { registry } = setup({
      readRekordbox: vi.fn<VerifyRegistryDeps['readRekordbox']>(async () => 'unreadable'),
      readEngine: vi.fn<VerifyRegistryDeps['readEngine']>(async () => {
        throw new Error('SQLITE_BUSY')
      }),
    })
    registry.register(
      entry('a', { places: new Set(['file', 'rekordbox', 'engine']), engine: 'ambiguous' }),
    )

    await registry.afterFlush(written)

    expect(registry.get('a')?.checks).toEqual([
      ok('file', 'fileIdentical'),
      unreadable('rekordbox', 'rekordboxUnreadable'),
      unreadable('engine', 'engineUnreadable'),
    ])
  })

  it('Traktor is judged against the entry the write matched, and dropped where it had none', async () => {
    const { deps, registry } = setup({
      readTraktor: vi.fn<VerifyRegistryDeps['readTraktor']>(async (list) =>
        list.map((e) => ('add' in e || e.before === null ? null : libraryOk('traktor'))),
      ),
    })
    const had: NmlPatch = { volume: 'Public', dir: '/:Musica/:', file: 'a.aiff', newFile: 'a.wav' }
    const none: NmlPatch = { volume: 'Public', dir: '/:Musica/:', file: 'b.aiff', newFile: 'b.wav' }
    registry.register(
      entry('a', {
        places: new Set(['file', 'traktor']),
        traktorPatch: had,
      }),
    )
    registry.register(entry('b', { places: new Set(['file', 'traktor']), traktorPatch: none }))
    registry.register(
      entry('c', {
        places: new Set(['file', 'traktor']),
        traktorPatch: { ...none, file: 'c.aiff' },
      }),
    )

    // The flush hands back patches that went through the queue's JSON: equal, not the same.
    const copy = (p: NmlPatch): NmlPatch => JSON.parse(JSON.stringify(p))
    await registry.afterFlush({
      ...written,
      traktor: {
        before: new Map([
          [traktorPatchKey(copy(had)), 'A.AIFF'],
          [traktorPatchKey(copy(none)), null],
        ]),
      },
    })

    expect(deps.readTraktor.mock.calls[0][0]).toEqual<TraktorExpect[]>([
      { patch: had, before: 'A.AIFF' },
      { patch: none, before: null },
    ])
    expect(stateOf(registry.get('a'), 'traktor')).toBe('ok')
    expect(registry.get('b')).toEqual({ status: 'ok', checks: [ok('file', 'fileIdentical')] })
    // A patch the write said nothing about is not a track Traktor lacks: it is unknown.
    expect(registry.get('c')?.checks[1]).toEqual(unreadable('traktor', 'traktorUnreadable'))
  })

  // What the write did to the cues of an entry it left on the source has to reach the check,
  // on the flush and on every re-read after it: a re-read compares nothing against cues read
  // long before, which the DJ may have changed in Traktor since.
  it("Traktor keeps the write's word on its cues for a retry that only reads again", async () => {
    const { deps, registry } = setup()
    deps.readTraktor.mockResolvedValueOnce([mismatch('traktor', 'traktorCuesChanged')])
    const p: NmlPatch = { volume: 'HD', dir: '/:M/:', file: 'a.mp3' }
    registry.register(entry('a', { places: new Set(['file', 'traktor']), traktorPatch: p }))
    await registry.afterFlush({
      ...written,
      traktor: {
        before: new Map([[traktorPatchKey(p), 'a.mp3']]),
        cuesKept: new Map([[traktorPatchKey(p), false]]),
      },
    })

    await registry.retry('a')

    const expected = { patch: p, before: 'a.mp3', cuesKept: false }
    expect(deps.readTraktor.mock.calls.map((c) => c[0])).toEqual([[expected], [expected]])
  })

  // Whether the write moved the entry with its cues where they were reaches the check with the
  // conversion's own patch, which says what shift the cues were owed.
  it("Traktor keeps the write's word on the cues it moved for a retry that only reads again", async () => {
    const { deps, registry } = setup()
    deps.readTraktor.mockResolvedValueOnce([mismatch('traktor', 'traktorCuesChanged')])
    const p: NmlPatch = {
      volume: 'HD',
      dir: '/:M/:',
      file: 'a.aiff',
      newFile: 'a.mp3',
      cueShift: { shiftMs: -51 },
    }
    registry.register(entry('a', { places: new Set(['file', 'traktor']), traktorPatch: p }))
    await registry.afterFlush({
      ...written,
      traktor: {
        before: new Map([[traktorPatchKey(p), 'a.aiff']]),
        cuesUnmoved: new Map([[traktorPatchKey(p), true]]),
      },
    })

    await registry.retry('a')

    const expected = { patch: p, before: 'a.aiff', cuesUnmoved: true }
    expect(deps.readTraktor.mock.calls.map((c) => c[0])).toEqual([[expected], [expected]])
  })

  // The playlists the write read are held to on the one read that follows it. For every read
  // after that the write's own word stands on which of them it took the entry out of: the
  // DJ's edits since cannot be told from a loss any other way. Before, a Retry kept nothing
  // and read as sound a track the write had left out of a playlist.
  describe('the playlists a Traktor write took the entry out of', () => {
    const p: NmlPatch = { volume: 'HD', dir: '/:M/:', file: 'a.mp3' }
    const peak = { id: 'L1', name: 'Peak time' }
    const house = { id: 'L2', name: 'House' }
    const wrote = (lost: LostList[]) => ({
      before: new Map([[traktorPatchKey(p), 'a.mp3']]),
      lists: new Map([[traktorPatchKey(p), [peak, house]]]),
      listsLost: new Map([[traktorPatchKey(p), lost]]),
    })
    const flushed = async (first: 'unreadable' | 'read') => {
      const { deps, registry } = setup()
      let back = false
      deps.readTraktor.mockImplementation(async (list) =>
        list.map((e) =>
          !back && (('listed' in e && e.listed?.length) || ('lost' in e && e.lost?.length))
            ? mismatch('traktor', 'traktorPlaylistMissing')
            : libraryOk('traktor'),
        ),
      )
      if (first === 'unreadable')
        deps.readTraktor.mockResolvedValueOnce([unreadable('traktor', 'traktorUnreadable')])
      registry.register(entry('a', { places: new Set(['file', 'traktor']), traktorPatch: p }))
      await registry.afterFlush({ ...written, traktor: wrote([peak]) })
      return {
        deps,
        registry,
        putBack: () => {
          back = true
        },
      }
    }

    it('are held to on a retry after a first read that failed', async () => {
      const { registry } = await flushed('unreadable')
      expect(stateOf(registry.get('a'), 'traktor')).toBe('unreadable')

      await registry.retry('a')

      expect(registry.get('a')?.checks[1]).toEqual(mismatch('traktor', 'traktorPlaylistMissing'))
    })

    it('are the only ones a retry that reads again is held to', async () => {
      const { deps, registry } = await flushed('read')

      await registry.retry('a')

      expect(registry.get('a')?.checks[1]).toEqual(mismatch('traktor', 'traktorPlaylistMissing'))
      expect(deps.readTraktor.mock.calls.map((c) => c[0][0])).toEqual([
        { patch: p, before: 'a.mp3', listed: [peak, house], lost: [peak] },
        { patch: p, before: 'a.mp3', lost: [peak] },
      ])
    })

    it('read as sound once the DJ puts the track back', async () => {
      const { registry, putBack } = await flushed('read')
      putBack()

      await registry.retry('a')

      expect(stateOf(registry.get('a'), 'traktor')).toBe('ok')
    })

    // The entry reads as still on the old file (a collection restored from a backup), so a
    // Retry hands the patch again and the queue writes it a second time.
    const writtenAgain = async (
      { deps, registry }: Awaited<ReturnType<typeof flushed>>,
      lost: LostList[],
    ) => {
      deps.readTraktor.mockResolvedValueOnce([mismatch('traktor', 'traktorStillOld')])
      await registry.retry('a')
      await registry.retry('a')
      await registry.afterQueueApplied('traktor', wrote(lost))
      return deps.readTraktor.mock.calls.at(-1)?.[0][0]
    }

    // A second write reads a collection the first already damaged: it finds nothing more to
    // lose, which proves no repair.
    it('stay after a second write that lost none', async () => {
      const t = await flushed('read')
      const reads = t.deps.readTraktor.mock.calls.length

      const last = await writtenAgain(t, [])

      expect(t.deps.readTraktor.mock.calls.length).toBe(reads + 2)
      expect(last).toMatchObject({ listed: [peak, house], lost: [peak] })
    })

    it('are gone for good once a later write made one vanish', async () => {
      const last = await writtenAgain(await flushed('read'), [{ ...peak, gone: true }])

      expect(last).toMatchObject({ lost: [{ ...peak, gone: true }] })
    })

    it('ask for nothing when the write lost none', async () => {
      const { deps, registry } = setup()
      registry.register(entry('a', { places: new Set(['file', 'traktor']), traktorPatch: p }))
      await registry.afterFlush({ ...written, traktor: wrote([]) })

      expect(deps.readTraktor.mock.calls[0][0][0]).toEqual({
        patch: p,
        before: 'a.mp3',
        listed: [peak, house],
      })
    })
  })

  it('a Traktor write that never happened is not read as if it had', async () => {
    const { deps, registry } = setup()
    const p: NmlPatch = { volume: 'Public', dir: '/:Musica/:', file: 'a.aiff', newFile: 'a.wav' }
    registry.register(entry('a', { places: new Set(['file', 'traktor']), traktorPatch: p }))
    registry.register(
      entry('b', { places: new Set(['file', 'traktor']), traktorPatch: { ...p, file: 'b.aiff' } }),
    )

    await registry.afterFlush({ ...written, traktor: 'failed' })
    expect(deps.readTraktor).not.toHaveBeenCalled()
    expect(registry.get('a')?.checks[1]).toEqual(unreadable('traktor', 'traktorUnreadable'))

    registry.register(
      entry('c', { places: new Set(['file', 'traktor']), traktorPatch: { ...p, file: 'c.aiff' } }),
    )
    await registry.afterFlush({ ...written, traktor: 'queued' })
    await registry.afterQueueApplied('traktor', 'failed')
    expect(deps.readTraktor).not.toHaveBeenCalled()
    expect(registry.get('c')?.checks[1]).toEqual(unreadable('traktor', 'traktorUnreadable'))
  })

  it('retry on an unreadable place re-reads only that place', async () => {
    const { deps, registry } = setup()
    deps.readRekordbox.mockResolvedValueOnce('unreadable')
    registry.register(
      entry('a', {
        places: new Set(['file', 'rekordbox', 'engine']),
        engine: { id: 1, quickCues: 'q', beatData: 'b', loops: 'l' },
      }),
    )
    await registry.afterFlush(written)
    deps.readEngine.mockClear()
    deps.emit.mockClear()

    expect(await registry.retry('a')).toBe('rechecked')

    expect(deps.readRekordbox).toHaveBeenCalledTimes(2)
    expect(deps.readRekordbox.mock.calls[1][0].map((e) => e.trackId)).toEqual(['a'])
    expect(deps.readEngine).not.toHaveBeenCalled()
    expect(deps.readFile).not.toHaveBeenCalled()
    expect(deps.requeue).not.toHaveBeenCalled()
    expect(deps.emit).toHaveBeenCalledWith('a', {
      status: 'ok',
      checks: [ok('file', 'fileIdentical'), libraryOk('rekordbox'), libraryOk('engine')],
      seq: 2,
    })
  })

  it('retry on a library mismatch re-enqueues that repoint and re-checks after apply', async () => {
    const { deps, registry } = setup()
    deps.readRekordbox.mockResolvedValueOnce([mismatch('rekordbox', 'rekordboxStillOld')])
    const a = entry('a')
    registry.register(a)
    await registry.afterFlush(written)

    expect(await registry.retry('a')).toBe('rechecked')

    expect(deps.requeue).toHaveBeenCalledWith('rekordbox', a)
    expect(deps.readFile).not.toHaveBeenCalled()
    expect(stateOf(registry.get('a'), 'rekordbox')).toBe('pending')
    expect(deps.readRekordbox).toHaveBeenCalledTimes(1)

    await registry.afterQueueApplied('rekordbox', 'written')

    expect(deps.readRekordbox).toHaveBeenCalledTimes(2)
    expect(registry.get('a')?.status).toBe('ok')
  })

  it('retry on a library that could not be read hands it the repoint again once the re-read finds it still on the old file', async () => {
    const { deps, registry } = setup()
    deps.readRekordbox
      .mockResolvedValueOnce([unreadable('rekordbox', 'rekordboxUnreadable')])
      .mockResolvedValueOnce([mismatch('rekordbox', 'rekordboxStillOld')])
    const a = entry('a')
    registry.register(a)
    await registry.afterFlush(written)

    expect(await registry.retry('a')).toBe('rechecked')

    expect(deps.requeue).toHaveBeenCalledWith('rekordbox', a)
    expect(stateOf(registry.get('a'), 'rekordbox')).toBe('pending')

    await registry.afterQueueApplied('rekordbox', 'written')

    expect(registry.get('a')?.status).toBe('ok')
  })

  // Handing the repoint again moves cues a second time when the row already names the
  // file (a same-path reconversion): only a library still on the old file gets it again.
  it.each([
    ['rekordbox', 'rekordboxCuesLost'],
    ['engine', 'enginePerformanceChanged'],
    ['traktor', 'traktorMissing'],
  ] as const)('retry on a %s %s only re-reads it, never repoints again', async (place, key) => {
    const p: NmlPatch = { volume: 'HD', dir: '/:M/:', file: 'a.aiff', newFile: 'a.wav' }
    const { deps, registry } = setup()
    const read = {
      rekordbox: deps.readRekordbox,
      engine: deps.readEngine,
      traktor: deps.readTraktor,
    }[place]
    read.mockResolvedValueOnce([mismatch(place, key)])
    registry.register(
      entry('a', {
        places: new Set(['file', place]),
        engine: { id: 1, quickCues: 'q', beatData: 'b', loops: 'l' },
        traktorPatch: p,
      }),
    )
    await registry.afterFlush({
      ...written,
      traktor: { before: new Map([[traktorPatchKey(p), 'a.aiff']]) },
    })

    await registry.retry('a')

    expect(deps.requeue).not.toHaveBeenCalled()
    expect(read).toHaveBeenCalledTimes(2)
    expect(stateOf(registry.get('a'), place)).toBe('ok')
  })

  // A row found on the written path is never handed the repoint again, whatever it says:
  // from and to being the same file, the repoint would find it and move its cues twice.
  it('retry on a conversion written over its own path never repoints, only re-reads', async () => {
    const { deps, registry } = setup()
    deps.readRekordbox.mockResolvedValueOnce([mismatch('rekordbox', 'rekordboxStillOld')])
    registry.register(entry('a', { from: '/Music/a.wav', source: '/Music/a.wav' }))
    await registry.afterFlush(written)

    await registry.retry('a')

    expect(deps.requeue).not.toHaveBeenCalled()
    expect(deps.readRekordbox).toHaveBeenCalledTimes(2)
  })

  // The same file spelled twice (another case on a case-insensitive volume, a link) is
  // still the same file: the repoint would find the moved row by it.
  it('retry compares the paths as the libraries resolve them', async () => {
    const { deps, registry } = setup({
      pathKey: vi.fn<NonNullable<VerifyRegistryDeps['pathKey']>>((p) => p.toLowerCase()),
    })
    deps.readRekordbox.mockResolvedValueOnce([mismatch('rekordbox', 'rekordboxStillOld')])
    registry.register(entry('a', { from: '/Music/A.WAV' }))
    await registry.afterFlush(written)

    await registry.retry('a')

    expect(deps.requeue).not.toHaveBeenCalled()
    expect(deps.pathKey).toHaveBeenCalledWith('/Music/A.WAV')
    expect(deps.pathKey).toHaveBeenCalledWith('/Music/a.wav')
  })

  // A flush or a queue apply hands over its whole batch at once, on the main process, and the
  // app resolves each path on disk (an lstat per component on a NAS): comparing every
  // repoint with every track would resolve N² times and freeze the app for seconds.
  it('a rekordbox write over a batch resolves each path once and lands each verdict on its track', async () => {
    const pathKey = vi.fn<NonNullable<VerifyRegistryDeps['pathKey']>>((p) =>
      p.normalize('NFC').toLowerCase(),
    )
    const { deps, registry } = setup({ pathKey })
    const ids = Array.from({ length: 40 }, (_, i) => `t${i}`)
    for (const id of ids) registry.register(entry(id))
    const list = ids.map((id) => ({ to: id === 't7' ? '/MUSIC/T7.WAV' : `/Music/${id}.wav` }))
    const results = ids.map((id) => ({
      written: true as const,
      id,
      witnessed: { [id]: { key: 'rekordboxCuesMisplaced' as const } },
    }))

    registry.rekordboxWritten(list, results)

    expect(pathKey.mock.calls.length).toBeLessThanOrEqual(2 * ids.length)
    await registry.afterFlush(written)
    const judged = deps.readRekordbox.mock.calls.flatMap(([l]) => l)
    expect(Object.fromEntries(judged.map((e) => [e.trackId, e.rekordboxWitness]))).toEqual(
      Object.fromEntries(ids.map((id) => [id, { [id]: { key: 'rekordboxCuesMisplaced' } }])),
    )
  })

  // A batch that began while the last one was still flushing: each flush judges only the
  // tracks registered before its own batch ended, against what it did.
  it('overlapping batches: each flush judges only the tracks its batch registered', async () => {
    const { deps, registry } = setup()
    registry.register(entry('a'))
    const first = registry.cut()
    registry.register(entry('b'))

    await registry.afterFlush(written, first)
    expect(deps.readRekordbox.mock.calls.map(([list]) => list.map((e) => e.trackId))).toEqual([
      ['a'],
    ])
    expect(stateOf(registry.get('b'), 'rekordbox')).toBe('checking')

    await registry.afterFlush({ rekordbox: 'off', engine: 'off', traktor: 'off', virtualdj: 'off' })
    expect(stateOf(registry.get('a'), 'rekordbox')).toBe('ok')
    expect(stateOf(registry.get('b'), 'rekordbox')).toBeUndefined()
  })

  // A nested end took nothing: the end that takes the run's repoints judges its tracks.
  it('a flush that left a library for a later end keeps its tracks checking for it', async () => {
    const { deps, registry } = setup()
    registry.register(entry('a'))
    await registry.afterFlush({
      rekordbox: 'later',
      engine: 'later',
      traktor: 'later',
      virtualdj: 'off',
    })
    expect(deps.readRekordbox).not.toHaveBeenCalled()
    expect(stateOf(registry.get('a'), 'rekordbox')).toBe('checking')

    await registry.afterFlush(written)
    expect(stateOf(registry.get('a'), 'rekordbox')).toBe('ok')
  })

  it('retry on a file or Music mismatch answers rerun-job while the source is still on disk', async () => {
    const { deps, registry } = setup()
    registry.register(
      entry('a', {
        verification: { status: 'mismatch', checks: [mismatch('file', 'filePcmDiffers')] },
        places: new Set(['file']),
      }),
    )
    registry.register(
      entry('m', {
        music: musicExpect,
        places: new Set(['file', 'appleMusic']),
        verification: {
          status: 'mismatch',
          checks: [ok('file', 'fileIdentical'), mismatch('appleMusic', 'musicMissing')],
        },
      }),
    )

    expect(await registry.retry('a')).toBe('rerun-job')
    expect(await registry.retry('m')).toBe('rerun-job')

    expect(deps.exists).toHaveBeenCalledWith('/Music/a.aiff')
    expect(deps.readFile).not.toHaveBeenCalled()
    expect(deps.readMusic).not.toHaveBeenCalled()
  })

  it('retry on a file mismatch after an in-place conversion only re-reads and answers rechecked', async () => {
    const { deps, registry } = setup()
    registry.register(
      entry('a', {
        from: '/Music/a.wav',
        source: '/Music/a.wav',
        to: '/Music/a.wav',
        places: new Set(['file']),
        verification: { status: 'mismatch', checks: [mismatch('file', 'filePcmDiffers')] },
      }),
    )

    expect(await registry.retry('a')).toBe('rechecked')

    expect(deps.readFile).toHaveBeenCalledTimes(1)
    expect(deps.readFile).toHaveBeenCalledWith(fileExpect('/Music/a.wav'))
    expect(registry.get('a')).toEqual({ status: 'ok', checks: [ok('file', 'fileIdentical')] })
  })

  // A swap converts one file and retires another: the copy the libraries followed is still
  // on disk, but the file converted in place is not, and only that one can be converted again.
  it('retry on a swap whose converted file is gone only re-reads', async () => {
    const { deps, registry } = setup({
      exists: vi.fn<VerifyRegistryDeps['exists']>(async (p) => p === '/Music/old.mp3'),
    })
    registry.register(
      entry('s', {
        from: '/Music/old.mp3',
        source: '/Music/s.flac',
        places: new Set(['file']),
        verification: { status: 'mismatch', checks: [mismatch('file', 'filePcmDiffers')] },
      }),
    )

    expect(await registry.retry('s')).toBe('rechecked')
    expect(deps.exists).toHaveBeenCalledWith('/Music/s.flac')
    expect(deps.readFile).toHaveBeenCalledTimes(1)
  })

  it('retry on a conversion written over its own source only re-reads', async () => {
    const { deps, registry } = setup()
    registry.register(
      entry('p', {
        from: '/Music/old.mp3',
        source: '/Music/p.wav',
        to: '/Music/p.wav',
        places: new Set(['file']),
        verification: { status: 'mismatch', checks: [mismatch('file', 'filePcmDiffers')] },
      }),
    )

    expect(await registry.retry('p')).toBe('rechecked')
    expect(deps.exists).not.toHaveBeenCalled()
  })

  // The Engine DJ destination writes its row during the job, not in the flush: it is
  // there to read whether the flush wrote Engine, queued it or had nothing for it.
  it.each(['off', 'queued', 'written'] as const)(
    'an Engine row the job wrote is read after a flush that was %s',
    async (engine) => {
      const { deps, registry } = setup()
      registry.register(
        entry('e', { places: new Set(['file', 'engine']), engine: 'absent', engineStep: true }),
      )

      await registry.afterFlush({ rekordbox: 'off', engine, traktor: 'off', virtualdj: 'off' })

      expect(deps.readEngine).toHaveBeenCalledWith([expect.objectContaining({ trackId: 'e' })])
      expect(registry.get('e')).toEqual({
        status: 'ok',
        checks: [ok('file', 'fileIdentical'), libraryOk('engine')],
      })
    },
  )

  it('the job writing Engine itself never makes rekordbox or Traktor read after their flush was off', async () => {
    const { deps, registry } = setup()
    const p: NmlPatch = { volume: 'HD', dir: '/:M/:', file: 'a.aiff', newFile: 'a.wav' }
    registry.register(
      entry('a', {
        places: new Set(['file', 'rekordbox', 'engine', 'traktor']),
        engine: 'absent',
        engineStep: true,
        traktorPatch: p,
      }),
    )

    await registry.afterFlush({ rekordbox: 'off', engine: 'off', traktor: 'off', virtualdj: 'off' })

    expect(deps.readRekordbox).not.toHaveBeenCalled()
    expect(deps.readTraktor).not.toHaveBeenCalled()
    expect(deps.readEngine).toHaveBeenCalledTimes(1)
    expect(registry.get('a')?.checks).toEqual([ok('file', 'fileIdentical'), libraryOk('engine')])
  })

  it('a rekordbox source with no row stays unlisted even when the job wrote Engine', async () => {
    const { deps, registry } = setup()
    registry.register(
      entry('a', {
        places: new Set(['file', 'rekordbox', 'engine']),
        rekordbox: 'absent',
        engine: 'absent',
        engineStep: true,
      }),
    )

    await registry.afterFlush(written)

    expect(deps.readRekordbox).not.toHaveBeenCalled()
    expect(registry.get('a')?.checks).toEqual([ok('file', 'fileIdentical'), libraryOk('engine')])
  })

  it('Traktor without a patch is never listed, and each library is read by its own reader', async () => {
    const { deps, registry } = setup()
    const p: NmlPatch = { volume: 'HD', dir: '/:M/:', file: 'b.aiff', newFile: 'b.wav' }
    const all = new Set<VerifyPlace>(['file', 'rekordbox', 'engine', 'traktor'])
    const engine = { id: 1, quickCues: 'q', beatData: 'b', loops: 'l' }
    registry.register(entry('a', { places: all, engine }))
    registry.register(entry('b', { places: all, engine, traktorPatch: p }))

    await registry.afterFlush({
      rekordbox: 'written',
      engine: 'written',
      traktor: { before: new Map([[traktorPatchKey(p), 'b.aiff']]) },
      virtualdj: 'off',
    })

    expect(deps.readRekordbox.mock.calls.map((c) => c[0].map((e) => e.trackId))).toEqual([
      ['a', 'b'],
    ])
    expect(deps.readEngine.mock.calls.map((c) => c[0].map((e) => e.trackId))).toEqual([['a', 'b']])
    expect(deps.readTraktor.mock.calls).toEqual([[[{ patch: p, before: 'b.aiff' }]]])
    expect(registry.get('a')?.checks).toEqual([
      ok('file', 'fileIdentical'),
      libraryOk('rekordbox'),
      libraryOk('engine'),
    ])
    expect(registry.get('b')?.checks).toEqual([
      ok('file', 'fileIdentical'),
      libraryOk('rekordbox'),
      libraryOk('engine'),
      libraryOk('traktor'),
    ])
  })

  it('retry when the source was deleted only re-reads', async () => {
    const { deps, registry } = setup({
      exists: vi.fn<VerifyRegistryDeps['exists']>(async () => false),
    })
    registry.register(
      entry('m', {
        music: musicExpect,
        places: new Set(['file', 'appleMusic']),
        verification: {
          status: 'mismatch',
          checks: [ok('file', 'fileIdentical'), mismatch('appleMusic', 'musicMissing')],
        },
      }),
    )

    expect(await registry.retry('m')).toBe('rechecked')

    expect(deps.readFile).toHaveBeenCalledTimes(1)
    expect(deps.readMusic).toHaveBeenCalledWith(musicExpect)
    expect(registry.get('m')?.status).toBe('ok')
  })

  it.each([
    [true, 1],
    [false, 0],
  ])(
    'a file still wrong after retry with the source gone carries fileSourceGone (Originals copy %s)',
    async (originalKept, kept) => {
      const { deps, registry } = setup({
        exists: vi.fn<VerifyRegistryDeps['exists']>(async () => false),
      })
      deps.readFile.mockResolvedValue(mismatch('file', 'filePcmDiffers'))
      registry.register(
        entry('a', {
          originalKept,
          places: new Set(['file']),
          verification: { status: 'mismatch', checks: [mismatch('file', 'filePcmDiffers')] },
        }),
      )

      await registry.retry('a')

      expect(registry.get('a')).toEqual({
        status: 'mismatch',
        checks: [
          { place: 'file', state: 'mismatch', detail: { key: 'fileSourceGone', params: { kept } } },
        ],
      })
      expect(deps.emit).toHaveBeenCalledWith('a', { ...registry.get('a'), seq: 1 })
    },
  )

  it('a library flush that failed reads unreadable and a failed queue apply never leaves it pending', async () => {
    const { deps, registry } = setup()
    registry.register(entry('a'))
    await registry.afterFlush({ ...written, rekordbox: 'failed' })
    expect(deps.readRekordbox).not.toHaveBeenCalled()
    expect(registry.get('a')?.checks[1]).toEqual(unreadable('rekordbox', 'rekordboxUnreadable'))

    registry.register(entry('b'))
    await registry.afterFlush({ ...written, rekordbox: 'queued' })
    await registry.afterQueueApplied('rekordbox', 'failed')
    expect(deps.readRekordbox).not.toHaveBeenCalled()
    expect(registry.get('b')?.checks[1]).toEqual(unreadable('rekordbox', 'rekordboxUnreadable'))
  })

  it('a reader that answers for another number of tracks marks them all unreadable', async () => {
    const { deps, registry } = setup()
    deps.readRekordbox.mockResolvedValueOnce([libraryOk('rekordbox')])
    registry.register(entry('a'))
    registry.register(entry('b'))

    await registry.afterFlush(written)

    expect(stateOf(registry.get('a'), 'rekordbox')).toBe('unreadable')
    expect(stateOf(registry.get('b'), 'rekordbox')).toBe('unreadable')
    expect(deps.emit).toHaveBeenCalledTimes(2)
  })

  it('a track registered twice in a batch is read once', async () => {
    const { deps, registry } = setup()
    const a = entry('a')
    registry.register(a)
    registry.register(a)
    registry.register(entry('a'))

    await registry.afterFlush(written)

    expect(deps.readRekordbox.mock.calls[0][0]).toHaveLength(1)
    expect(deps.emit).toHaveBeenCalledTimes(1)
  })

  it('a check that finishes after the track was converted again never lands on it', async () => {
    let finish: (v: PlaceCheck[]) => void = () => {}
    const { deps, registry } = setup()
    deps.readRekordbox.mockReturnValueOnce(new Promise((r) => (finish = r)))
    registry.register(entry('a'))
    const flushing = registry.afterFlush(written)
    const again = entry('a')
    registry.register(again)

    finish([mismatch('rekordbox', 'rekordboxStillOld')])
    await flushing

    expect(deps.emit).not.toHaveBeenCalled()
    expect(registry.get('a')).toBe(again.verification)
    expect(stateOf(registry.get('a'), 'rekordbox')).toBe('checking')
  })

  it('a queue apply does not re-read a track converted again since it was held', async () => {
    const { deps, registry } = setup()
    registry.register(entry('a'))
    await registry.afterFlush({ ...written, rekordbox: 'queued' })
    registry.register(entry('a'))
    await registry.afterFlush(written)
    deps.readRekordbox.mockClear()

    await registry.afterQueueApplied('rekordbox', 'written')

    expect(deps.readRekordbox).not.toHaveBeenCalled()
  })

  it('a track verified while the rest of its batch is still read is not forgotten before its emit', async () => {
    let finish: (v: PlaceCheck[]) => void = () => {}
    const { deps, registry } = setup()
    deps.readEngine.mockReturnValueOnce(new Promise((r) => (finish = r)))
    registry.register(entry('x'))
    registry.register(
      entry('y', {
        places: new Set(['file', 'engine']),
        engine: { id: 1, quickCues: 'q', beatData: 'b', loops: 'l' },
      }),
    )
    const flushing = registry.afterFlush(written)
    await new Promise((r) => setTimeout(r, 0))
    registry.register(entry('z'))

    finish([libraryOk('engine')])
    await flushing

    expect(deps.emit).toHaveBeenCalledWith('x', {
      status: 'ok',
      checks: [ok('file', 'fileIdentical'), libraryOk('rekordbox')],
      seq: 1,
    })
  })

  // A batch begun the moment the reads are in must not find the tracks done but not yet sent.
  it.each([0, 1, 2, 3, 4, 5, 6])(
    'a batch registered %i ticks after the reads land still lets the flush send its tracks',
    async (ticks) => {
      const { deps, registry } = setup()
      registry.register(entry('x'))
      deps.readRekordbox.mockImplementationOnce(async (list) => {
        let at: Promise<void> = Promise.resolve()
        for (let i = 0; i < ticks; i++) at = at.then(() => {})
        void at.then(() => registry.register(entry('z')))
        return list.map(() => libraryOk('rekordbox'))
      })

      await registry.afterFlush(written, 1)

      expect(deps.emit).toHaveBeenCalledWith('x', expect.objectContaining({ status: 'ok' }))
    },
  )

  it.each([0, 1, 2, 3, 4, 5, 6])(
    'a batch registered %i ticks after a queue apply reads lets it send its tracks',
    async (ticks) => {
      const { deps, registry } = setup()
      registry.register(entry('x'))
      await registry.afterFlush({ ...written, rekordbox: 'queued' })
      deps.readRekordbox.mockImplementationOnce(async (list) => {
        let at: Promise<void> = Promise.resolve()
        for (let i = 0; i < ticks; i++) at = at.then(() => {})
        void at.then(() => registry.register(entry('z')))
        return list.map(() => libraryOk('rekordbox'))
      })

      await registry.afterQueueApplied('rekordbox', 'written')

      expect(deps.emit).toHaveBeenLastCalledWith('x', expect.objectContaining({ status: 'ok' }))
    },
  )

  it('a retry that turns ok while Music is still read is not forgotten before its emit', async () => {
    let finish: (v: PlaceCheck) => void = () => {}
    const { deps, registry } = setup({
      exists: vi.fn<VerifyRegistryDeps['exists']>(async () => false),
    })
    deps.readMusic.mockReturnValueOnce(new Promise((r) => (finish = r)))
    const checks = [mismatch('file', 'filePcmDiffers'), ok('appleMusic', 'musicOne')]
    registry.register(
      entry('m', {
        music: musicExpect,
        places: new Set(['file', 'appleMusic']),
        verification: { status: 'mismatch', checks },
      }),
    )
    await registry.afterFlush(written)
    const retrying = registry.retry('m')
    await new Promise((r) => setTimeout(r, 0))
    registry.register(entry('n', { places: new Set(['file']) }))
    await registry.afterFlush(written)
    registry.register(entry('o', { places: new Set(['file']) }))

    finish(ok('appleMusic', 'musicOne'))
    await retrying

    expect(deps.emit).toHaveBeenLastCalledWith('m', {
      status: 'ok',
      checks: [ok('file', 'fileIdentical'), ok('appleMusic', 'musicOne')],
      seq: 2,
    })
  })

  it('a new batch forgets the tracks already verified and keeps the open ones', async () => {
    const { deps, registry } = setup()
    deps.readRekordbox.mockResolvedValueOnce([
      libraryOk('rekordbox'),
      mismatch('rekordbox', 'rekordboxStillOld'),
    ])
    registry.register(entry('done'))
    registry.register(entry('wrong'))
    await registry.afterFlush(written)
    registry.register(entry('held'))
    await registry.afterFlush({ ...written, rekordbox: 'queued' })

    registry.register(entry('next'))

    expect(registry.get('done')).toBeUndefined()
    expect(registry.get('wrong')?.status).toBe('mismatch')
    expect(registry.get('held')?.status).toBe('pending')
  })

  it('a queue apply landing while a retry re-reads the file is kept', async () => {
    let finish: (v: PlaceCheck) => void = () => {}
    const { deps, registry } = setup()
    deps.readFile.mockReturnValueOnce(new Promise((r) => (finish = r)))
    const verification = {
      status: 'mismatch' as const,
      checks: [mismatch('file', 'filePcmDiffers'), checking('rekordbox')],
    }
    registry.register(
      entry('a', {
        from: '/Music/a.wav',
        source: '/Music/a.wav',
        to: '/Music/a.wav',
        verification,
      }),
    )
    await registry.afterFlush({ ...written, rekordbox: 'queued' })

    const retrying = registry.retry('a')
    await registry.afterQueueApplied('rekordbox', 'written')
    finish(ok('file', 'fileIdentical'))
    await retrying

    expect(registry.get('a')).toEqual({
      status: 'ok',
      checks: [ok('file', 'fileIdentical'), libraryOk('rekordbox')],
    })
  })

  it('a repoint retried with the program closed reads checking, not waiting for it to close', async () => {
    const { deps, registry } = setup()
    deps.readRekordbox.mockResolvedValueOnce([mismatch('rekordbox', 'rekordboxStillOld')])
    deps.requeue.mockImplementation(() => {
      expect(stateOf(registry.get('a'), 'rekordbox')).toBe('pending')
      return false
    })
    registry.register(entry('a'))
    await registry.afterFlush(written)

    await registry.retry('a')
    expect(registry.get('a')?.checks[1]).toEqual(checking('rekordbox'))

    await registry.afterQueueApplied('rekordbox', 'written')
    expect(registry.get('a')?.status).toBe('ok')
  })

  it('retry on an unreadable Traktor re-reads with what the write matched', async () => {
    const { deps, registry } = setup()
    deps.readTraktor.mockResolvedValueOnce('unreadable')
    const p: NmlPatch = { volume: 'Public', dir: '/:Musica/:', file: 'a.aiff', newFile: 'a.wav' }
    registry.register(entry('a', { places: new Set(['file', 'traktor']), traktorPatch: p }))
    await registry.afterFlush({
      ...written,
      traktor: { before: new Map([[traktorPatchKey(p), 'a.aiff']]) },
    })

    await registry.retry('a')

    expect(deps.readTraktor.mock.calls[1][0]).toEqual([{ patch: p, before: 'a.aiff' }])
    expect(stateOf(registry.get('a'), 'traktor')).toBe('ok')
  })

  // A refused write leaves the patches in the queue: the next apply writes them, and the
  // track held on them is read back then, against what that write matched.
  it('a Traktor apply refused with its patches still queued is re-checked when they land', async () => {
    const { deps, registry } = setup()
    const p: NmlPatch = { volume: 'Public', dir: '/:Musica/:', file: 'a.aiff', newFile: 'a.wav' }
    registry.register(entry('a', { places: new Set(['file', 'traktor']), traktorPatch: p }))
    await registry.afterFlush({ ...written, traktor: 'queued' })

    await registry.afterQueueApplied('traktor', 'failed', true)
    expect(registry.get('a')?.checks[1]).toEqual(unreadable('traktor', 'traktorUnreadable'))
    expect(deps.readTraktor).not.toHaveBeenCalled()

    await registry.afterQueueApplied('traktor', {
      before: new Map([[traktorPatchKey(p), 'a.aiff']]),
    })
    expect(deps.readTraktor.mock.calls[0][0]).toEqual([{ patch: p, before: 'a.aiff' }])
    expect(stateOf(registry.get('a'), 'traktor')).toBe('ok')
  })

  it('a discarded Traktor queue leaves nothing to re-check', async () => {
    const { deps, registry } = setup()
    const p: NmlPatch = { volume: 'Public', dir: '/:Musica/:', file: 'a.aiff', newFile: 'a.wav' }
    registry.register(entry('a', { places: new Set(['file', 'traktor']), traktorPatch: p }))
    await registry.afterFlush({ ...written, traktor: 'queued' })

    await registry.afterQueueApplied('traktor', 'failed')
    await registry.afterQueueApplied('traktor', {
      before: new Map([[traktorPatchKey(p), 'a.aiff']]),
    })
    expect(deps.readTraktor).not.toHaveBeenCalled()
  })

  // A write that failed changed nothing: what the last one matched still holds, and a retry
  // reads with it instead of answering unreadable without looking.
  it('a failed Traktor write keeps what the last write matched for the retry', async () => {
    const { deps, registry } = setup()
    deps.readTraktor.mockResolvedValueOnce([mismatch('traktor', 'traktorStillOld')])
    const p: NmlPatch = { volume: 'Public', dir: '/:Musica/:', file: 'a.aiff', newFile: 'a.wav' }
    registry.register(entry('a', { places: new Set(['file', 'traktor']), traktorPatch: p }))
    await registry.afterFlush({
      ...written,
      traktor: { before: new Map([[traktorPatchKey(p), 'a.aiff']]) },
    })
    await registry.retry('a')
    await registry.afterQueueApplied('traktor', 'failed', true)
    expect(registry.get('a')?.checks[1]).toEqual(unreadable('traktor', 'traktorUnreadable'))

    await registry.retry('a')

    expect(deps.readTraktor).toHaveBeenCalledTimes(2)
    expect(deps.readTraktor.mock.calls[1][0]).toEqual([{ patch: p, before: 'a.aiff' }])
    expect(stateOf(registry.get('a'), 'traktor')).toBe('ok')
  })

  // Never written, there is nothing to read against: the retry hands the patch again.
  it('retry on a Traktor patch never written hands it again instead of answering unreadable', async () => {
    const { deps, registry } = setup()
    const p: NmlPatch = { volume: 'Public', dir: '/:Musica/:', file: 'a.aiff', newFile: 'a.wav' }
    const a = entry('a', { places: new Set(['file', 'traktor']), traktorPatch: p })
    registry.register(a)
    await registry.afterFlush({ ...written, traktor: 'failed' })

    await registry.retry('a')

    expect(deps.requeue).toHaveBeenCalledWith('traktor', a)
    expect(stateOf(registry.get('a'), 'traktor')).toBe('pending')
    await registry.afterQueueApplied('traktor', {
      before: new Map([[traktorPatchKey(p), 'a.aiff']]),
    })
    expect(stateOf(registry.get('a'), 'traktor')).toBe('ok')
  })

  // The renderer applies an update only for the conversion it holds and only when it is newer
  // than what it has: the result came back as seq 0, so every later word must count up.
  it('every emit names its conversion and counts up across the flush, a queue apply and a retry', async () => {
    const { deps, registry } = setup()
    const checks = [ok('file', 'fileIdentical'), checking('rekordbox')]
    registry.register(
      entry('a', { verification: { status: 'checking', checks, job: 'job-1', seq: 0 } }),
    )
    deps.readRekordbox.mockResolvedValueOnce([mismatch('rekordbox', 'rekordboxStillOld')])
    await registry.afterFlush(written)
    await registry.retry('a')
    await registry.afterQueueApplied('rekordbox', 'written')

    const sent = deps.emit.mock.calls.map(([, v]) => [v.job, v.seq])
    expect(sent).toEqual([
      ['job-1', 1],
      ['job-1', 2],
      ['job-1', 3],
    ])
  })

  it('a conversion of the same track again counts its own updates from the start', async () => {
    const { deps, registry } = setup()
    const checks = [ok('file', 'fileIdentical'), checking('rekordbox')]
    deps.readRekordbox.mockResolvedValueOnce([mismatch('rekordbox', 'rekordboxStillOld')])
    registry.register(
      entry('a', { verification: { status: 'checking', checks, job: 'j1', seq: 0 } }),
    )
    await registry.afterFlush(written)
    registry.register(
      entry('a', { verification: { status: 'checking', checks, job: 'j2', seq: 0 } }),
    )
    await registry.afterFlush(written)

    expect(deps.emit.mock.calls.map(([, v]) => [v.job, v.seq])).toEqual([
      ['j1', 1],
      ['j2', 1],
    ])
  })

  // The job's add never reached Music and the DJ added it by hand: the amber line that said
  // so is answered by reading Music again for the entry the add made, not left standing.
  it('a manual Music add re-reads Music for the entry it made', async () => {
    const { deps, registry } = setup()
    const checks = [ok('file', 'fileIdentical'), mismatch('appleMusic', 'musicMissing')]
    registry.register(
      entry('a', {
        places: new Set(['file', 'appleMusic']),
        music: musicExpect,
        verification: { status: 'mismatch', checks, job: 'j', seq: 0 },
      }),
    )
    await registry.afterFlush(written)

    await registry.musicAdded('a', 'NEWPID')

    expect(deps.readMusic).toHaveBeenCalledWith({ ...musicExpect, pid: 'NEWPID' })
    expect(registry.get('a')?.status).toBe('ok')
    expect(deps.emit).toHaveBeenLastCalledWith('a', expect.objectContaining({ status: 'ok' }))
  })

  it('a manual Music add for a track never checked in Music reads nothing', async () => {
    const { deps, registry } = setup()
    registry.register(entry('a'))
    await registry.musicAdded('a', 'NEWPID')
    await registry.musicAdded('gone', 'NEWPID')
    expect(deps.readMusic).not.toHaveBeenCalled()
  })

  it('retry on a track it does not know rejects with an error key', async () => {
    const { registry } = setup()
    await expect(registry.retry('nope')).rejects.toThrow(/^SURCO_ERR:verifyUnknownTrack$/)
  })
})

// Under never the original an overwrite replaced waits in Copias for this verdict: the
// libraries answer last, so it is their read that keeps or drops it, and the DJ is told
// it stayed when it did.
describe('the original held under never', () => {
  afterEach(() => {
    configureOriginalKeeper(null)
    configureBackupDiscarder(null)
  })

  async function holdFor(to: string) {
    const storedPath = join(mkdtempSync(join(tmpdir(), 'surco-held-')), 'a.aiff')
    writeFileSync(storedPath, '')
    const store = {
      stash: vi.fn(async (path: string) => ({
        id: 'held',
        name: 'x',
        originalPath: path,
        storedPath,
        bytes: 0,
        trashedAt: 0,
        reason: 'renamed' as const,
      })),
      remove: vi.fn(async (_id: string) => {}),
    }
    configureOriginalKeeper(policyKeeper(() => 'never', store.stash))
    configureBackupDiscarder((e) => store.remove(e.id))
    await keepOriginal('/Music/a.aiff', 'renamed', to, { untilChecked: true })
    return { store, token: claimHeldOriginal(to) }
  }

  it('is reported kept with the library mismatch that kept it', async () => {
    const { store, token } = await holdFor('/Music/a.wav')
    const { deps, registry } = setup()
    deps.readRekordbox.mockResolvedValueOnce([mismatch('rekordbox', 'rekordboxStillOld')])
    registry.register(entry('a', { heldOriginal: token }))
    await registry.afterFlush(written)
    expect(deps.emit.mock.calls[0][1]).toMatchObject({
      status: 'mismatch',
      originalHeld: 'kept',
    })
    expect(store.remove).not.toHaveBeenCalled()
  })

  it('is dropped when every place adds up', async () => {
    const { store, token } = await holdFor('/Music/a.wav')
    const { deps, registry } = setup()
    registry.register(entry('a', { heldOriginal: token }))
    await registry.afterFlush(written)
    expect(deps.emit.mock.calls[0][1]).not.toHaveProperty('originalHeld')
    expect(store.remove).toHaveBeenCalledWith('held')
  })

  it('is dropped when a retry reads back ok, and the line stops saying it was kept', async () => {
    const { store, token } = await holdFor('/Music/a.wav')
    const { deps, registry } = setup()
    deps.readRekordbox.mockResolvedValueOnce([unreadable('rekordbox', 'rekordboxUnreadable')])
    registry.register(entry('a', { heldOriginal: token }))
    await registry.afterFlush(written)
    expect(deps.emit.mock.calls[0][1]).toMatchObject({ originalHeld: 'kept' })
    await registry.retry('a')
    expect(deps.emit.mock.calls[1][1]).toMatchObject({ status: 'ok' })
    expect(deps.emit.mock.calls[1][1]).not.toHaveProperty('originalHeld')
    expect(store.remove).toHaveBeenCalledWith('held')
  })

  it('is not settled by a track whose entry holds no copy', async () => {
    const { store } = await holdFor('/Music/a.wav')
    const { registry } = setup()
    registry.register(entry('a'))
    await registry.afterFlush(written)
    expect(store.remove).not.toHaveBeenCalled()
  })
})
