// @vitest-environment node
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { createRekordboxQueue } from './rekordboxQueue'
import { buildTraktorTree, traktorCue } from './traktor4Fixture'
import { applyPatches, type NmlPatch } from './traktorNml'
import type { SyncResult } from './traktorNmlLibrary'
import {
  discardedRelocations,
  heldTraktorPaths,
  holdInQueue,
  nmlPatchOf,
  type QueuedNmlPatch,
  queuedNmlPatch,
  stackNmlPatch,
  syncQueuedPatches,
} from './traktorPatchQueue'

const patch = (over: Partial<NmlPatch> = {}): NmlPatch => ({
  volume: 'Macintosh HD',
  dir: '/:Musica/:',
  file: 'uno.aiff',
  newFile: 'uno.flac',
  outputVolume: 'Macintosh HD',
  outputDir: '/:Musica/:',
  outputFile: 'uno.flac',
  ...over,
})

describe('queuedNmlPatch', () => {
  // The queue lives in a JSON file so a patch survives Traktor staying open past the
  // run, or Surco quitting. JSON turns a Uint8Array into an object of numbered keys, so
  // a cue tree stored raw came back as something readTraktorMarkers cannot read, and the
  // track's cues would be lost on the write the queue exists to make.
  it('keeps the cue tree byte for byte through the queue file', () => {
    const tree = buildTraktorTree([traktorCue('Drop', 0, 79672.64, 1)])
    const stored = JSON.parse(JSON.stringify(queuedNmlPatch(patch({ cueTree: tree }))))

    expect(nmlPatchOf(stored)).toEqual(patch({ cueTree: tree }))
  })

  it('leaves a patch without cues without them', () => {
    const stored = JSON.parse(JSON.stringify(queuedNmlPatch(patch())))

    expect(nmlPatchOf(stored)).toEqual(patch())
  })

  // The queue keeps one entry per source, so converting the same track again while the
  // first patch still waits replaces it instead of writing both.
  it('names the source the entry is found by, whatever its Unicode form', () => {
    const nfd = queuedNmlPatch(patch({ file: 'Café.aiff'.normalize('NFD') }))
    const nfc = queuedNmlPatch(patch({ file: 'Café.aiff'.normalize('NFC') }))

    expect(nfd.from).toBe(nfc.from)
    expect(nfd.from).not.toBe(queuedNmlPatch(patch({ dir: '/:Otra/:' })).from)
    expect(nfd.to).toBe('uno.flac')
  })
})

describe('discardedRelocations', () => {
  // A replacement's patch discarded from the queue never moves the entry, so To review must
  // stop telling the DJ Traktor followed the new file. Only a replace relocates, and the
  // store knows the new file by its full path.
  it('names the new file of each replacement a discard drops, and nothing for a plain conversion', () => {
    const replaced = queuedNmlPatch(
      patch({ relocates: true, newFile: undefined, outputVolume: 'Gig', outputDir: '/:Sets/:' }),
    )
    const converted = queuedNmlPatch(patch())

    expect(discardedRelocations([replaced, converted], 'Macintosh HD')).toEqual([
      '/Volumes/Gig/Sets/uno.flac',
    ])
  })
})

describe('heldTraktorPaths', () => {
  // The USB export summary reads the collection with Traktor open: a held conversion must
  // read as the file it will point at, by the full path the export reads, not as missing.
  it('names where each held conversion and replacement takes a file, and skips patches that move nothing', () => {
    const converted = queuedNmlPatch(patch())
    const replaced = queuedNmlPatch(
      patch({
        file: 'dos.aiff',
        relocates: true,
        newFile: undefined,
        outputVolume: 'Gig',
        outputDir: '/:Sets/:',
        outputFile: 'dos.flac',
      }),
    )
    const cues = queuedNmlPatch(patch({ file: 'tres.aiff', newFile: undefined }))

    expect(heldTraktorPaths([converted, replaced, cues], 'Macintosh HD')).toEqual(
      new Map([
        ['/Musica/uno.aiff', '/Musica/uno.flac'],
        ['/Musica/dos.aiff', '/Volumes/Gig/Sets/dos.flac'],
      ]),
    )
  })
})

describe('holdInQueue', () => {
  const state = (parts: { kind: 'repoint' | 'cues' }[]) => ({
    tracks: parts.length,
    changes: 0,
    items: parts.map((p, i) => ({ key: `track:${i}`, label: '', parts: [p] })),
  })

  // Held patches are written by the queue's next apply, which waits for Traktor to close
  // rather than asking again: the user has just said no to closing it.
  it('stores the patches in the queue and asks it to apply them when it can', async () => {
    const queue = { enqueue: vi.fn(() => true), state: () => state([]), applyQuietly: vi.fn() }

    await holdInQueue(queue, () => 'Macintosh HD').hold([patch()], '/c.nml')

    expect(queue.enqueue).toHaveBeenCalledWith([], [queuedNmlPatch(patch())])
    expect(queue.applyQuietly).toHaveBeenCalledOnce()
  })

  // Saved cues waiting in the same queue are checked against the collection when they are
  // written and do not depend on a run's order; only a conversion's patch does.
  it('counts as waiting only while a conversion patch is in the queue', () => {
    const queue = (parts: { kind: 'repoint' | 'cues' }[]) => ({
      enqueue: vi.fn(() => true),
      state: () => state(parts),
      applyQuietly: vi.fn(),
    })

    expect(holdInQueue(queue([]), () => 'Macintosh HD').waiting()).toBe(false)
    expect(holdInQueue(queue([{ kind: 'cues' }]), () => 'Macintosh HD').waiting()).toBe(false)
    expect(
      holdInQueue(queue([{ kind: 'cues' }, { kind: 'repoint' }]), () => 'Macintosh HD').waiting(),
    ).toBe(true)
  })
})

describe('syncQueuedPatches', () => {
  it('writes every waiting patch in one sync', async () => {
    const sync = vi.fn(
      async (_path: string, _patches: NmlPatch[]): Promise<SyncResult> => ({
        written: true,
        matched: 2,
      }),
    )
    const queued = [patch(), patch({ file: 'dos.aiff' })].map((p) => queuedNmlPatch(p))

    const results = await syncQueuedPatches('/c.nml', queued, sync, 'Macintosh HD')

    expect(sync).toHaveBeenCalledWith('/c.nml', [patch(), patch({ file: 'dos.aiff' })])
    expect(results).toEqual([{ written: true }, { written: true }])
  })

  // The queue refuses and keeps everything on the reasons that stop a whole collection,
  // and drops the patches that simply found no track, as the run's own sync does.
  it('reports a refusal the queue keeps the patches for, and a miss it drops them for', async () => {
    const queued = [queuedNmlPatch(patch())]
    const answer = (reason: SyncResult['reason']) => async () => ({
      written: false,
      matched: 0,
      reason,
    })

    expect(
      await syncQueuedPatches('/c.nml', queued, answer('traktor-running'), 'Macintosh HD'),
    ).toEqual([{ written: false, reason: 'rekordbox-running' }])
    for (const reason of ['backup-failed', 'unreadable', 'write-failed'] as const)
      expect(await syncQueuedPatches('/c.nml', queued, answer(reason), 'Macintosh HD')).toEqual([
        { written: false, reason },
      ])
    expect(await syncQueuedPatches('/c.nml', queued, answer('no-matches'), 'Macintosh HD')).toEqual(
      [{ written: false, reason: 'no-match' }],
    )
  })

  it('takes as written a move that went in while on hold and finds nothing left to do', async () => {
    const again = [{ ...queuedNmlPatch(patch()), wrote: 4000 }]
    const sync = async () => ({ written: false, matched: 0, reason: 'no-matches' as const })
    expect(await syncQueuedPatches('/c.nml', again, sync, 'Macintosh HD')).toEqual([
      { written: true },
    ])
  })
})

describe('the Traktor queue holding a run', () => {
  // The whole path a held run takes: kept in the queue file while Traktor is open, read
  // back by a fresh Surco, and written in one sync once Traktor closes, a re-converted
  // track only once and with its latest patch.
  it('writes the held patches after a restart, the latest per track, in one sync', async () => {
    let text: string | null = null
    const store = {
      read: () => text,
      write: (t: string) => {
        text = t
      },
      setAside: () => {},
    }
    const sync = vi.fn(
      async (_path: string, _patches: NmlPatch[]): Promise<SyncResult> => ({
        written: true,
        matched: 2,
      }),
    )
    const make = () =>
      createRekordboxQueue<QueuedNmlPatch>({
        store,
        collection: () => '/c.nml',
        applyBatch: async () => ({ ok: true, wrote: false, outcomes: [] }),
        repoint: (nml, list) => syncQueuedPatches(nml, list, sync, 'Macintosh HD'),
        nodeStamps: async () => ({}),
        onChange: () => {},
      })
    const tree = buildTraktorTree([traktorCue('Drop', 0, 1000, 1)])
    const held = holdInQueue({ ...make(), applyQuietly: () => {} }, () => 'Macintosh HD')
    await held.hold(
      [patch({ newFile: 'uno.mp3' }), patch({ file: 'dos.aiff', outputFile: 'dos.flac' })],
      '/c.nml',
    )
    await held.hold([patch({ cueTree: tree })], '/c.nml')

    const result = await make().apply(async () => true)

    expect(result).toMatchObject({ status: 'applied', tracks: 2 })
    expect(sync).toHaveBeenCalledOnce()
    expect(sync).toHaveBeenCalledWith('/c.nml', [
      patch({ cueTree: tree }),
      patch({ file: 'dos.aiff', outputFile: 'dos.flac' }),
    ])
    expect(make().isEmpty()).toBe(true)
  })

  // An AIFF converted to MP3 in its folder while the collection could not be written: the
  // patch waits, the DJ moves a cue in Traktor, and the write lands after a restart. Written
  // as a bare move, every cue sat 51 ms early on the MP3, the one the DJ moved and the ones
  // they never touched, and nothing said so.
  describe('with cues on an entry the DJ edited while it waited', () => {
    const cue = (name: string, start: string, hot: number) =>
      `<CUE_V2 NAME="${name}" DISPL_ORDER="0" TYPE="0" START="${start}" LEN="0.000000" REPEATS="-1" HOTCUE="${hot}"></CUE_V2>`
    const collection = (file: string, drop: string, brk: string) =>
      '<NML VERSION="19"><COLLECTION ENTRIES="1"><ENTRY TITLE="Uno">' +
      `<LOCATION DIR="/:Musica/:" FILE="${file}" VOLUME="Macintosh HD"></LOCATION>` +
      `${cue('Drop', drop, 1)}${cue('Break', brk, 2)}</ENTRY></COLLECTION></NML>`
    const converted = patch({
      newFile: 'uno.mp3',
      outputFile: 'uno.mp3',
      cueTree: buildTraktorTree([
        traktorCue('Drop', 0, 2051.18, 1),
        traktorCue('Break', 0, 5051.18, 2),
      ]),
      cueShift: { shiftMs: -51.18 },
    })
    const heldThenRestarted = async (edit: (path: string) => void) => {
      const path = join(mkdtempSync(join(tmpdir(), 'surco-tq-')), 'collection.nml')
      writeFileSync(path, collection('uno.aiff', '2000.000000', '5000.000000'))
      let text: string | null = null
      const store = {
        read: () => text,
        write: (t: string) => {
          text = t
        },
        setAside: () => {},
      }
      const write = async (nml: string, list: NmlPatch[]): Promise<SyncResult> => {
        writeFileSync(
          nml,
          applyPatches(readFileSync(nml, 'utf8'), list, () => false),
        )
        return { written: true, matched: list.length }
      }
      const make = () =>
        createRekordboxQueue<QueuedNmlPatch>({
          store,
          collection: () => path,
          applyBatch: async () => ({ ok: true, wrote: false, outcomes: [] }),
          repoint: (nml, list) => syncQueuedPatches(nml, list, write, 'Macintosh HD'),
          nodeStamps: async () => ({}),
          onChange: () => {},
        })
      await holdInQueue({ ...make(), applyQuietly: () => {} }, () => 'Macintosh HD').hold(
        [converted],
        path,
      )
      edit(path)
      await make().apply(async () => true)
      return readFileSync(path, 'utf8')
    }

    it('writes the cue tree and the shift it was held with when the DJ changed nothing', async () => {
      const out = await heldThenRestarted(() => {})

      expect(out).toBe(collection('uno.mp3', '2051.180000', '5051.180000'))
    })

    it('moves every cue by the conversion’s shift, the one the DJ moved included', async () => {
      const out = await heldThenRestarted((path) =>
        writeFileSync(path, collection('uno.aiff', '2500.000000', '5000.000000')),
      )

      expect(out).toBe(collection('uno.mp3', '2551.180000', '5051.180000'))
    })
  })
})

// A conversion and a name fix of the same file wait under the same source while Traktor
// stays open. The later one replaced the earlier whole: a name fixed after a trim threw away
// the cue shift, so the cues only the collection holds stayed off the audio by what was cut,
// and a conversion after a name fix wrote the old name back.
describe('stackNmlPatch', () => {
  const tree = buildTraktorTree([traktorCue('Drop', 0, 1000, 1)])
  const converted = queuedNmlPatch(
    patch({ newFile: undefined, outputFile: undefined, cueTree: tree, cueShift: { shiftMs: -48 } }),
    'held at conversion',
  )
  const renamed = (from: string, to: string) =>
    queuedNmlPatch(
      {
        volume: 'Macintosh HD',
        dir: '/:Musica/:',
        file: 'uno.aiff',
        tags: { title: { from, to } },
      },
      'held at rename',
    )

  it('keeps the waiting conversion and its cues when a name fix of the same file follows', () => {
    const stacked = stackNmlPatch(converted, renamed('Uno', 'Uno (Edit)'))

    expect(nmlPatchOf(stacked)).toEqual({
      ...nmlPatchOf(converted),
      tags: { title: { from: 'Uno', to: 'Uno (Edit)' } },
    })
    expect(stacked.entryState).toBe('held at conversion')
  })

  it('keeps a waiting name fix when a conversion of the same file follows', () => {
    const stacked = stackNmlPatch(renamed('Uno', 'Uno (Edit)'), converted)

    expect(nmlPatchOf(stacked)).toEqual({
      ...nmlPatchOf(converted),
      tags: { title: { from: 'Uno', to: 'Uno (Edit)' } },
    })
    expect(stacked.entryState).toBe('held at conversion')
  })

  // The entry still says what the first fix was read from, so a second fix of the same
  // name has to be checked against that and land on the latest.
  it('chains two fixes of one name from what the entry still says', () => {
    const stacked = stackNmlPatch(renamed('Uno', 'Uno (Edit)'), renamed('Uno (Edit)', 'Uno (Dub)'))

    expect(stacked.patch.tags).toEqual({ title: { from: 'Uno', to: 'Uno (Dub)' } })
  })

  // A conversion done again moves the cues from the file as it is now, so the earlier
  // tree and shift are replaced, never added up.
  it('replaces a waiting conversion with a later one of the same file', () => {
    const again = queuedNmlPatch(patch({ cueShift: { shiftMs: -10 } }), 'held again')

    expect(stackNmlPatch(converted, again)).toEqual(again)
  })
})

// What the DJ does in Traktor while a patch waits must survive the patch: the stars and cues
// the entry had when the patch was held are noted, and if they changed by the time Traktor
// closes, the entry only moves to the converted file.
describe('a held patch and the DJ’s edits in Traktor', () => {
  const collection = (ranking: string) => {
    const path = join(mkdtempSync(join(tmpdir(), 'surco-tq-')), 'collection.nml')
    const write = (r: string) =>
      writeFileSync(
        path,
        '<NML VERSION="19"><COLLECTION ENTRIES="1"><ENTRY TITLE="Uno">' +
          '<LOCATION DIR="/:Musica/:" FILE="uno.aiff" VOLUME="Macintosh HD"></LOCATION>' +
          `<INFO RANKING="${r}"></INFO></ENTRY></COLLECTION></NML>`,
      )
    write(ranking)
    return { path, write }
  }
  const sync = () =>
    vi.fn(
      async (_path: string, _patches: NmlPatch[]): Promise<SyncResult> => ({
        written: true,
        matched: 1,
      }),
    )

  it('notes the entry as it is when the patch is held', async () => {
    const nml = collection('153')
    const queue = {
      enqueue: vi.fn(() => true),
      state: () => ({ tracks: 0, changes: 0, items: [] }),
      applyQuietly: vi.fn(),
    }

    await holdInQueue(queue, () => 'Macintosh HD').hold([patch({ ranking: 51 })], nml.path)

    const [[, held]] = queue.enqueue.mock.calls as unknown as [[unknown, QueuedNmlPatch[]]]
    expect(held[0].entryState).toEqual(expect.any(String))
  })

  it('writes the whole patch while the entry is unchanged', async () => {
    const nml = collection('153')
    const queue = {
      enqueue: vi.fn(() => true),
      state: () => ({ tracks: 0, changes: 0, items: [] }),
      applyQuietly: vi.fn(),
    }
    await holdInQueue(queue, () => 'Macintosh HD').hold([patch({ ranking: 51 })], nml.path)
    const [[, held]] = queue.enqueue.mock.calls as unknown as [[unknown, QueuedNmlPatch[]]]
    const write = sync()

    await syncQueuedPatches(nml.path, held, write, 'Macintosh HD')

    expect(write.mock.calls[0][1]).toEqual([patch({ ranking: 51 })])
  })

  it('leaves the stars the DJ set after the patch was held', async () => {
    const nml = collection('153')
    const queue = {
      enqueue: vi.fn(() => true),
      state: () => ({ tracks: 0, changes: 0, items: [] }),
      applyQuietly: vi.fn(),
    }
    await holdInQueue(queue, () => 'Macintosh HD').hold([patch({ ranking: 51 })], nml.path)
    const [[, held]] = queue.enqueue.mock.calls as unknown as [[unknown, QueuedNmlPatch[]]]
    nml.write('255')
    const write = sync()

    await syncQueuedPatches(nml.path, held, write, 'Macintosh HD')

    expect(write.mock.calls[0][1]).toEqual([patch()])
  })

  // A boot-disk path leaves the volume empty and Traktor names the disk. Matched without it,
  // the entry was never noted, so a patch held while Traktor was open went in whole and put
  // the file's cue back over the one the DJ moved. The move keeps the shift, which the
  // moved cue needs as much as any other.
  it('leaves a cue the DJ moved on a boot-disk track while the patch waited', async () => {
    const path = join(mkdtempSync(join(tmpdir(), 'surco-tq-')), 'collection.nml')
    const write = (start: string) =>
      writeFileSync(
        path,
        '<NML VERSION="19"><COLLECTION ENTRIES="1"><ENTRY TITLE="Uno">' +
          '<LOCATION DIR="/:Musica/:" FILE="uno.aiff" VOLUME="Macintosh HD"></LOCATION>' +
          `<CUE_V2 NAME="Drop" DISPL_ORDER="0" TYPE="0" START="${start}" LEN="0.000000" REPEATS="-1" HOTCUE="1"></CUE_V2>` +
          '</ENTRY></COLLECTION></NML>',
      )
    write('10000.000000')
    const queue = {
      enqueue: vi.fn(() => true),
      state: () => ({ tracks: 0, changes: 0, items: [] }),
      applyQuietly: vi.fn(),
    }
    const onBoot = patch({
      volume: '',
      outputVolume: '',
      cueTree: buildTraktorTree([traktorCue('Drop', 0, 9949, 1)]),
      cueShift: { shiftMs: 51 },
    })
    await holdInQueue(queue, () => 'Macintosh HD').hold([onBoot], path)
    const [[, held]] = queue.enqueue.mock.calls as unknown as [[unknown, QueuedNmlPatch[]]]
    write('12000.000000')
    const sync = vi.fn(
      async (_path: string, _patches: NmlPatch[]): Promise<SyncResult> => ({
        written: true,
        matched: 1,
      }),
    )

    await syncQueuedPatches(path, held, sync, 'Macintosh HD')

    expect(sync.mock.calls[0][1]).toEqual([
      patch({ volume: '', outputVolume: '', cueShift: { shiftMs: 51 } }),
    ])
  })

  // Patches held for one collection cannot be written to another, and wait in that
  // collection's own queue. Counted as waiting, they held every run made in this one behind
  // them.
  it('does not hold a run behind patches waiting for another collection', () => {
    const queue = {
      enqueue: vi.fn(() => true),
      applyQuietly: vi.fn(),
      state: () => ({ tracks: 0, changes: 0, elsewhere: 1, items: [] }),
    }
    expect(holdInQueue(queue, () => 'Macintosh HD').waiting()).toBe(false)
  })

  it('holds a run behind patches waiting for this collection while another collection waits too', () => {
    const queue = {
      enqueue: vi.fn(() => true),
      applyQuietly: vi.fn(),
      state: () => ({
        tracks: 1,
        changes: 0,
        elsewhere: 1,
        items: [{ key: 'track:0', label: '', parts: [{ kind: 'repoint' as const }] }],
      }),
    }
    expect(holdInQueue(queue, () => 'Macintosh HD').waiting()).toBe(true)
  })
})
