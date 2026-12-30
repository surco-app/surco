import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { DjProgram } from '../shared/djProgram'
import type { TransferEvent } from '../shared/transferApi'
import type { TrackCues } from '../shared/types'
import { type LibraryLocations, libraryTracksIn } from './libraryFileUse'
import type { QueueApply } from './rekordboxQueue'
import type { QueueOp } from './rekordboxQueueOps'
import { planTraktorBatch } from './traktorBatchPlan'
import { readTraktorTrackCues } from './traktorCues'
import { traktorDisksFor } from './traktorCuesWrite'
import { onTraktorDisks } from './traktorDisks'
import { findEntries } from './traktorNml'
import { readTraktorPlaylist, readTraktorTree } from './traktorPlaylists'
import { addsOnFor } from './transferAdds'
import { readTransfer, type TransferReadDeps } from './transferRead'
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
const nmlWith = (...entries: string[]) => `<?xml version="1.0" encoding="UTF-8" standalone="no" ?>
<NML VERSION="20"><COLLECTION ENTRIES="${entries.length}">
${entries.join('\n')}
</COLLECTION>
<PLAYLISTS><NODE TYPE="FOLDER" NAME="$ROOT"><SUBNODES COUNT="0"></SUBNODES></NODE></PLAYLISTS></NML>
`
const NEW = '/Volumes/USB 1/m/z.flac'
// A source track with no grid: the plan warns noGrid, and the track still travels.
const SOURCE_CUES: TrackCues = {
  contentId: 'x',
  analysed: true,
  grid: [],
  strong: [],
  phrases: [],
  cues: [],
  wave: null,
  durationMs: 200000,
  fingerprint: 'f',
  gridFingerprint: 'g',
}

type Names = (mounts: string[]) => Promise<{ names: Record<string, string>; silent: string[] }>
const named: Names = async (mounts) => ({
  names: Object.fromEntries(mounts.map((m) => [m, m === 'USB 1' ? 'USB' : m])),
  silent: [],
})
const silent: Names = async (mounts) => ({ names: {}, silent: mounts })

// Llevar from rekordbox to Traktor with the real plan, run and Traktor writer, on a collection
// in a temporary file. Each step asks the disk names on its own, as the app does: the plan,
// the writer's batches, and the run's lookups (the cues step).
function llevar(
  start: string,
  names: { plan: Names; batch: Names; run: Names },
  source: TrackCues = SOURCE_CUES,
) {
  const file = join(mkdtempSync(join(tmpdir(), 'surco-transfer-plan-')), 'collection.nml')
  let nml = start
  writeFileSync(file, nml)
  const libraries = { traktor: file, rekordbox: '', engine: '', serato: [], virtualdj: [] }
  const tracksIn = (asked: Names) =>
    onTraktorDisks(
      async (program, paths) =>
        program === 'rekordbox'
          ? { found: new Map(paths.map((p) => [p, `rb:${p}`])), ambiguous: new Set<string>() }
          : libraryTracksIn(program, libraries as unknown as LibraryLocations, paths),
      asked,
      () => BOOT,
    )
  const programs: DjProgram[] = ['rekordbox', 'traktor', 'engine', 'serato', 'virtualdj']
  const readOf = (p: DjProgram) =>
    p === 'rekordbox'
      ? {
          tree: async () => [{ id: 'p', name: 'Set', kind: 'playlist' as const }],
          playlist: async () => [{ path: NEW }],
        }
      : { tree: async () => readTraktorTree(nml), playlist: async () => [] }
  const read = Object.fromEntries(programs.map((p) => [p, readOf(p)]))
  const cues = Object.fromEntries(
    programs.map((p) => [
      p,
      {
        trackCues: async (id: string) =>
          p === 'rekordbox' ? source : readTraktorTrackCues(nml, id),
      },
    ]),
  )
  const plan = () =>
    readTransfer({ from: 'rekordbox', to: 'traktor', playlistIds: ['p'] } as never, {
      read: read as unknown as TransferReadDeps['read'],
      cues: cues as unknown as TransferReadDeps['cues'],
      tracksIn: tracksIn(names.plan),
      pathKey: (p) => p,
      leadOf: async () => 0,
      stat: async () => ({}),
      addsOn: addsOnFor({
        platform: 'darwin',
        volumes: '/Volumes',
        seratoRoots: () => [],
        volumeNames: names.plan,
        bootVolume: () => BOOT,
        traktorDisks: async () => ({
          letters: [],
          volumes: [...new Set(findEntries(nml).map((e) => e.volume))],
        }),
        engineLibraryDir: () => '',
        virtualdjRoots: () => [],
      }),
      platform: 'darwin',
      smartListIds: () => new Set(),
    })
  const queued: QueueOp[] = []
  const events: TransferEvent[] = []
  let saved: string | null = null
  let ids = 0
  const runner = createTransferRunner({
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
    tracksIn: tracksIn(names.run),
    cues: cues as unknown as TransferRunDeps['cues'],
    read: read as unknown as TransferRunDeps['read'],
    smartListIds: () => new Set(),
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
  })
  const go = async () => {
    const planned = await plan()
    expect(await runner.start(planned, 'traktor', 'rekordbox')).toBe('started')
    while (queued.length > 0) {
      const ops = queued.splice(0)
      const batch = planTraktorBatch(
        nml,
        ops,
        BOOT,
        new Date(0),
        await traktorDisksFor(ops, names.batch),
      )
      nml = batch.nml
      writeFileSync(file, nml)
      const result: QueueApply = {
        status: 'applied',
        tracks: 0,
        changes: 0,
        notices: [],
        written: [],
        outcomes: batch.outcomes,
      }
      await runner.settled('traktor', result)
    }
    return planned
  }
  const rows = () =>
    readTraktorTree(nml)
      .filter((n) => n.name === 'Set')
      .map((set) => readTraktorPlaylist(nml, set.id, BOOT).map((t) => t.path ?? ''))
  return { go, rows, events, nml: () => nml }
}

// Many DJs keep a mirror pen drive: the same folders, another disk name.
const MIRROR = nmlWith(entry('z.flac', '/:m/:', 'BACKUP', 'bk01'))

describe('Llevar a Traktor when a disk does not say its name', () => {
  // Matched by its folders on any disk, the track was taken for the mirror's entry: the cues
  // went onto the other disk's track and the playlist was left without it.
  it('tells the track on a disk that did not answer in the plan, and touches no other disk', async () => {
    const run = llevar(MIRROR, { plan: silent, batch: silent, run: silent })
    const planned = await run.go()
    expect(planned.warnings.silentDisk).toEqual([NEW])
    expect(planned.existing).toEqual([])
    expect(run.nml().slice(0, run.nml().indexOf('</COLLECTION>'))).toBe(
      MIRROR.slice(0, MIRROR.indexOf('</COLLECTION>')),
    )
    expect(run.events.at(-1)).toMatchObject({ phase: 'done', tracks: 0, notFound: [] })
  })

  // The disk answered the plan and the writer, then not the cues step: the track the run
  // added is found by the entry the add made, not by its folders on any disk.
  it('finds a track this run added by the entry its add made, when the disk does not answer later', async () => {
    const run = llevar(MIRROR, { plan: named, batch: named, run: silent })
    await run.go()
    expect(run.events.at(-1)).toMatchObject({
      phase: 'done',
      tracks: 1,
      playlists: 1,
      notFound: [],
      incompletePlaylists: [],
    })
    expect(run.rows()).toEqual([['/Volumes/USB/m/z.flac']])
    expect(
      findEntries(run.nml())
        .filter((e) => e.file)
        .map((e) => e.volume),
    ).toEqual(['BACKUP', 'USB'])
  })
})

describe('Llevar onto a track Traktor already holds with work of its own', () => {
  const cue = (type: number, start: number, hotcue: number, grid = '') =>
    `<CUE_V2 NAME="n.n." DISPL_ORDER="0" TYPE="${type}" START="${start}.000000" LEN="0.000000" REPEATS="-1" HOTCUE="${hotcue}">${grid}</CUE_V2>`
  const marker = (start: number) => cue(4, start, -1, '<GRID BPM="120.000000"></GRID>')
  const holding = (...cues: string[]) =>
    nmlWith(entry('z.flac', '/:m/:', 'USB', 'u1').replace('</ENTRY>', `${cues.join('')}</ENTRY>`))
  const source: TrackCues = {
    ...SOURCE_CUES,
    grid: Array.from({ length: 64 }, (_, i) => ({ ms: 40 + i * 500, beat: (i % 4) + 1 })),
    cues: [
      { id: 'a', ms: 4040, kind: 1, color: 22 },
      { id: 'b', ms: 8040, kind: 2, color: 22 },
    ],
  }
  const names = { plan: named, batch: named, run: named }

  // Traktor's writer refuses a set that drops a loop, or a grid over several markers: the DJ
  // pressed Llevar and not one cue of the track arrived.
  it('brings the cues that fit and leaves the loop on its pad', async () => {
    const run = llevar(holding(marker(0), cue(5, 2000, 2)), names, source)
    await run.go()
    expect(run.events.at(-1)).toMatchObject({ phase: 'done', refused: [] })
    expect(run.nml()).toContain('TYPE="5" START="2000.000000"')
    expect(run.nml()).toContain('START="4040.000000"')
    expect(run.nml()).not.toContain('START="8040.000000"')
  })

  it('brings the cues to a track with several grid markers and leaves every marker', async () => {
    const run = llevar(holding(marker(0), marker(60000)), names, source)
    const planned = await run.go()
    expect(planned.warnings.noGrid).toEqual([NEW])
    expect(run.events.at(-1)).toMatchObject({ phase: 'done', refused: [] })
    expect(run.nml()).toContain('START="4040.000000"')
    expect(run.nml().match(/TYPE="4"/g)).toHaveLength(2)
  })
})
