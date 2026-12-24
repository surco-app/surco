import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { DjProgram } from '../shared/djProgram'
import type { TransferEvent } from '../shared/transferApi'
import type { TransferPlan } from '../shared/transferPlan'
import { type LibraryLocations, libraryTracksIn } from './libraryFileUse'
import type { QueueApply } from './rekordboxQueue'
import type { QueueOp } from './rekordboxQueueOps'
import { planTraktorBatch } from './traktorBatchPlan'
import { readTraktorTrackCues } from './traktorCues'
import { traktorDisksFor } from './traktorCuesWrite'
import { onTraktorDisks } from './traktorDisks'
import { readTraktorPlaylist, readTraktorTree } from './traktorPlaylists'
import { createTransferRunner, type TransferRunDeps } from './transferRun'

vi.mock('electron-log/main', () => ({ default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }))
vi.mock('electron', () => ({ app: { isPackaged: false } }))
vi.mock('./settings', () => ({ getSettings: () => ({ traktorNmlPath: '' }) }))

const BOOT = 'Macintosh HD'
const META = {
  title: 'Z',
  artist: 'Artist',
  album: '',
  albumArtist: '',
  genre: '',
  label: '',
  remixer: '',
  comment: '',
  year: '',
  trackNumber: '',
  discNumber: '',
}

const entry = (file: string, dir: string, volume: string, id: string) =>
  `<ENTRY TITLE="${file}"><LOCATION DIR="${dir}" FILE="${file}" VOLUME="${volume}" VOLUMEID="${id}"></LOCATION><INFO PLAYTIME="200"></INFO></ENTRY>`
const COLLECTION = `<?xml version="1.0" encoding="UTF-8" standalone="no" ?>
<NML VERSION="20"><COLLECTION ENTRIES="2">
${entry('c.mp3', '/:m/:', 'USB', 'a1b2')}
${entry('h.mp3', '/:Users/:dj/:', BOOT, 'b00t')}
</COLLECTION>
<PLAYLISTS><NODE TYPE="FOLDER" NAME="$ROOT"><SUBNODES COUNT="0"></SUBNODES></NODE></PLAYLISTS></NML>
`

// macOS mounts the disk named USB at /Volumes/USB 1 (a second disk of that name, or a stale
// folder), and lists the boot disk in /Volumes as a link to /.
const volumeNames = async (mounts: string[]) => ({
  names: Object.fromEntries(mounts.map((m) => [m, m === 'USB 1' ? 'USB' : m])),
  silent: [] as string[],
})

const NEW = '/Volumes/USB 1/m/z.flac'
const HELD = '/Volumes/USB 1/m/c.mp3'
const HOME = `/Volumes/${BOOT}/Users/dj/h.mp3`

// A Llevar a Traktor from start to end, every batch worked out by the Traktor writer on a
// collection held in a temporary file, with the disk names the writer itself asks for.
function traktor() {
  const file = join(mkdtempSync(join(tmpdir(), 'surco-transfer-traktor-')), 'collection.nml')
  writeFileSync(file, COLLECTION)
  let nml = COLLECTION
  const libraries = { traktor: file, rekordbox: '', engine: '', serato: [], virtualdj: [] }
  const tracksIn = onTraktorDisks(
    (program, paths) => libraryTracksIn(program, libraries as unknown as LibraryLocations, paths),
    volumeNames,
    () => BOOT,
  )
  const queued: QueueOp[] = []
  const events: TransferEvent[] = []
  let saved: string | null = null
  let ids = 0
  const deps: TransferRunDeps = {
    queue: () => ({
      enqueue: (ops) => {
        queued.push(...ops)
      },
      queuedOps: () => [...queued],
      dropMany: (gone) => {
        const kept = queued.filter((op) => !gone.includes(op.id))
        queued.splice(0, queued.length, ...kept)
      },
      settled: async () => {},
      busy: () => false,
      applyQuietly: () => {},
      hold: () => {},
    }),
    moments: { begin: () => {}, hold: () => {} },
    isRunning: async () => false,
    tracksIn,
    cues: Object.fromEntries(
      (['rekordbox', 'traktor', 'engine', 'serato', 'virtualdj'] as DjProgram[]).map((p) => [
        p,
        { trackCues: async (contentId: string) => readTraktorTrackCues(nml, contentId) },
      ]),
    ) as TransferRunDeps['cues'],
    read: Object.fromEntries(
      (['rekordbox', 'traktor', 'engine', 'serato', 'virtualdj'] as DjProgram[]).map((p) => [
        p,
        { tree: async () => readTraktorTree(nml) },
      ]),
    ) as TransferRunDeps['read'],
    smartListIds: () => new Set(),
    replacing: () => {},
    meta: async () => META,
    facts: async () => null,
    copies: async () => [],
    restore: async () => ({ ok: true }),
    store: {
      read: () => saved,
      write: (text) => {
        saved = text
      },
    },
    emit: (event) => events.push(event),
    now: () => 1000,
    newId: () => `op${++ids}`,
  }
  const runner = createTransferRunner(deps)
  const writeAll = async (): Promise<void> => {
    while (queued.length > 0) {
      const ops = queued.splice(0)
      const planned = planTraktorBatch(
        nml,
        ops,
        BOOT,
        new Date(0),
        await traktorDisksFor(ops, volumeNames),
      )
      nml = planned.nml
      writeFileSync(file, nml)
      const result: QueueApply = {
        status: 'applied',
        tracks: 0,
        changes: 0,
        notices: [],
        written: [],
        outcomes: planned.outcomes,
      }
      await runner.settled('traktor', result)
    }
  }
  const plan = async (): Promise<TransferPlan> => {
    const there = await tracksIn('traktor', [NEW, HELD, HOME])
    const existing = [HELD, HOME].map((path) => {
      const contentId = there.found.get(path) as string
      const cues = readTraktorTrackCues(nml, contentId)
      return {
        path,
        wanted: [],
        contentId,
        fingerprint: cues?.fingerprint ?? '',
        gridFingerprint: cues?.gridFingerprint ?? '',
      }
    })
    const added = there.found.has(NEW) ? [] : [{ path: NEW, wanted: [] }]
    return {
      existing: there.found.has(NEW)
        ? [...existing, { ...existing[0], path: NEW, contentId: there.found.get(NEW) as string }]
        : existing,
      added,
      // As the plan sets it: a playlist the destination already holds is made again.
      playlists: [
        {
          path: ['Set'],
          tracks: [NEW, HELD, HOME],
          replaces: readTraktorTree(nml).some((n) => n.name === 'Set'),
        },
      ],
      counts: { tracks: 3, existing: 3 - added.length, added: added.length, playlists: 1 },
      warnings: {
        missing: [],
        unreadable: [],
        ambiguous: [],
        noGrid: [],
        unanalysed: [],
        unknownDisk: [],
        networkPath: [],
        readOnlyDisk: [],
        formatRefused: [],
        silentDisk: [],
        unmeasuredFrom: [],
        unmeasuredTo: [],
        calls: 0,
        slots: 0,
        callsIn: [],
        slotsIn: [],
        repeats: 0,
        repeatsIn: [],
      },
    }
  }
  const rows = (): string[][] =>
    readTraktorTree(nml)
      .filter((n) => n.name === 'Set')
      .map((set) => readTraktorPlaylist(nml, set.id, BOOT).map((t) => t.path ?? ''))
  const collection = (): string => nml.slice(0, nml.indexOf('</COLLECTION>'))
  return { runner, writeAll, plan, rows, collection, events }
}

describe('Llevar a Traktor with tracks on a disk mounted under another folder name', () => {
  // The playlist is made in a batch of its own that names its tracks by path: looked up by the
  // mount folder, every row of a disk Traktor names otherwise was dropped, and the result
  // still counted the playlist as made.
  it('puts every track in its playlist, counts it, and a second run adds nothing', async () => {
    const t = traktor()
    const rows = [['/Volumes/USB/m/z.flac', '/Volumes/USB/m/c.mp3', '/Users/dj/h.mp3']]
    const done = {
      phase: 'done',
      tracks: 3,
      playlists: 1,
      notFound: [],
      failed: [],
      failedPlaylists: [],
      incompletePlaylists: [],
    }
    expect(await t.runner.start(await t.plan(), 'traktor', 'rekordbox')).toBe('started')
    await t.writeAll()
    expect(t.rows()).toEqual(rows)
    expect(t.events.at(-1)).toMatchObject(done)
    const collection = t.collection()
    expect(collection.match(/FILE="z\.flac"/g)).toHaveLength(1)
    expect(await t.runner.start(await t.plan(), 'traktor', 'rekordbox')).toBe('started')
    await t.writeAll()
    expect(t.collection()).toBe(collection)
    expect(t.rows()).toEqual(rows)
    expect(t.events.at(-1)).toMatchObject(done)
  })

  // Vicent, 18/12: a playlist arrives with the same rows in the same order, repeats included.
  // rekordbox «90s» had 62 rows and Traktor got 54, each repeat left out.
  it('keeps the rows a playlist repeats, in their order', async () => {
    const t = traktor()
    const plan = await t.plan()
    const repeated = [NEW, HELD, NEW, HOME, HELD]
    plan.playlists = [{ ...plan.playlists[0], tracks: repeated }]
    expect(await t.runner.start(plan, 'traktor', 'rekordbox')).toBe('started')
    await t.writeAll()
    const z = '/Volumes/USB/m/z.flac'
    const c = '/Volumes/USB/m/c.mp3'
    expect(t.rows()).toEqual([[z, c, z, '/Users/dj/h.mp3', c]])
    expect(t.events.at(-1)).toMatchObject({ playlists: 1, incompletePlaylists: [] })
  })
})
