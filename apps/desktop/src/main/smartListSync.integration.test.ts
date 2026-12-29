import { mkdirSync, mkdtempSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { File as TagFile } from 'node-taglib-sharp'
import { beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => {
  const { mkdtempSync } = require('node:fs')
  const { tmpdir } = require('node:os')
  const { join } = require('node:path')
  const dir = mkdtempSync(join(tmpdir(), 'surco-smartsync-userdata-'))
  return {
    app: { isPackaged: false, getPath: () => dir },
    ipcMain: { handle: vi.fn() },
    BrowserWindow: { fromWebContents: vi.fn(), getAllWindows: () => [] },
  }
})
vi.mock('./settings', () => ({ getSettings: () => ({ traktorNmlPath: '' }) }))
vi.mock('./rekordboxProcess', () => ({ isRekordboxRunning: vi.fn(async () => false) }))
vi.mock('./traktorProcess', () => ({ isTraktorRunning: vi.fn(async () => false) }))

import type { DjEditMain, DjMainTable, DjReadMain } from '../shared/djApi'
import { SMART_PLAYS_FIELD } from '../shared/smartList'
import type { SourceNode } from '../shared/types'
import { readMeta } from './ffmpeg'
import { openRekordboxDb } from './rekordboxDb'
import { writeRekordboxPlaylistFixture } from './rekordboxPlaylistsFixture'
import { rekordboxEdit, rekordboxRead } from './rekordboxPlaylistsIpc'
import { applyRekordboxBatch } from './rekordboxPlaylistWrite'
import { createRekordboxQueue, type RekordboxQueue } from './rekordboxQueue'
import { createSessionBackup } from './rekordboxSessionBackup'
import { encodeSine } from './sineTone.fixture'
import { createSmartListStore } from './smartListStore'
import { createdIdInQueue, createSmartSync } from './smartListSync'
import { createTagIndex } from './tagIndex'
import { applyTraktorBatch } from './traktorCuesWrite'
import { traktorEdit } from './traktorPlaylistEditIpc'
import { traktorRead } from './traktorPlaylistsIpc'

const BOOT = 'Macintosh HD'
const dir = mkdtempSync(join(tmpdir(), 'surco-smartsync-'))
const rekordboxDb = join(dir, 'rekordbox', 'master.db')
const traktorNml = join(dir, 'traktor', 'collection.nml')

// The DJ's grouping separator: «Bases / Makina» is two values, so «Has Bases» takes it.
const TRACKS = {
  both: 'Bases / Makina',
  bases: 'Bases',
  melody: 'Melodía',
  empty: '',
  onlyRekordbox: 'Bases',
  onlyTraktor: 'Bases',
} as const
type Name = keyof typeof TRACKS
const IN_REKORDBOX: Name[] = ['both', 'bases', 'melody', 'empty', 'onlyRekordbox']
const IN_TRAKTOR: Name[] = ['both', 'bases', 'melody', 'empty', 'onlyTraktor']
const paths = {} as Record<Name, string>

function setGrouping(path: string, grouping: string): void {
  const file = TagFile.createFromPath(path)
  try {
    file.tag.grouping = grouping
    file.save()
  } finally {
    file.dispose()
  }
  // The index notices a change by mtime and size; a retag can keep the size and land in the
  // same mtime tick, so the mtime is pushed past the old one as a real save would.
  const later = new Date(statSync(path).mtimeMs + 1000)
  utimesSync(path, later, later)
}

// Every path the sync asks a program to put in a playlist, so the test sees what the sync sends
// and not only what the writer, which also skips paths outside its collection, lets through.
function askedPaths(edit: DjEditMain): { edit: DjEditMain; asked: string[] } {
  const asked: string[] = []
  return {
    asked,
    edit: {
      ...edit,
      save: (change, label) => {
        if (change.kind === 'add' || change.kind === 'create')
          asked.push(...(change.tracks ?? []).flatMap((t) => t.paths))
        return edit.save(change, label)
      },
    },
  }
}

function traktorEntry(path: string): string {
  const folder = path.slice(0, path.lastIndexOf('/') + 1)
  const file = path.slice(folder.length)
  return `<ENTRY TITLE="${file}"><LOCATION DIR="${folder.replace(/\//g, '/:')}" FILE="${file}" VOLUME="${BOOT}" VOLUMEID="v"></LOCATION>\n<INFO PLAYTIME="1" PLAYTIME_FLOAT="1.000000"></INFO>\n</ENTRY>`
}

function writeTraktorFixture(): void {
  const entries = IN_TRAKTOR.map((name) => traktorEntry(paths[name]))
  writeFileSync(
    traktorNml,
    `<?xml version="1.0" encoding="UTF-8" standalone="no" ?>\n<NML VERSION="20"><COLLECTION ENTRIES="${entries.length}">\n${entries.join('\n')}\n</COLLECTION>\n<PLAYLISTS><NODE TYPE="FOLDER" NAME="$ROOT"><SUBNODES COUNT="0"></SUBNODES>\n</NODE>\n</PLAYLISTS>\n<INDEXING></INDEXING>\n</NML>\n`,
  )
}

function writeRekordboxFixture(): void {
  writeRekordboxPlaylistFixture(rekordboxDb, {
    content: IN_REKORDBOX.map((name, i) => ({
      ID: String(101 + i),
      FolderPath: paths[name],
      FileType: 1,
      Title: name,
      Length: 1,
    })),
    keys: [],
    playlists: [],
    links: [],
  })
}

// The queue file lives in memory, since the test is about the edits it applies, not what it
// keeps across a restart; ordered and addsTracks are as in production.
function memoryQueue(
  collection: string,
  own: Pick<Parameters<typeof createRekordboxQueue>[0], 'applyBatch' | 'ordered' | 'addsTracks'>,
): RekordboxQueue {
  let text: string | null = null
  return createRekordboxQueue({
    store: {
      read: () => text,
      write: (t) => {
        text = t
      },
      setAside: () => {
        text = null
      },
    },
    collection: () => collection,
    ...own,
    repoint: async () => [],
    nodeStamps: async () => ({}),
    onChange: () => {},
  })
}

function playlistNamed(nodes: SourceNode[], name: string): SourceNode[] {
  return nodes.flatMap((node) => [
    ...(node.kind === 'playlist' && node.name === name ? [node] : []),
    ...playlistNamed(node.children ?? [], name),
  ])
}

async function tracksIn(read: DjReadMain, name: string): Promise<string[]> {
  const found = playlistNamed(await read.tree(), name)
  expect(found).toHaveLength(1)
  const entries = await read.playlist(found[0].id)
  return entries.flatMap((e) => (e.path && !e.separator ? [e.path] : [])).sort()
}

const pathsOf = (...names: Name[]): string[] => names.map((name) => paths[name]).sort()

beforeAll(() => {
  const music = join(dir, 'music')
  mkdirSync(music)
  mkdirSync(join(dir, 'rekordbox'))
  mkdirSync(join(dir, 'traktor'))
  for (const [name, grouping] of Object.entries(TRACKS) as [Name, string][]) {
    paths[name] = encodeSine(music, name, 'mp3')
    if (grouping) setGrouping(paths[name], grouping)
  }
  writeRekordboxFixture()
  writeTraktorFixture()
}, 30_000)

// Both programs with their real readers and writers, and nothing shared between two tests but
// the collections on disk.
function realPrograms(own: string) {
  const rekordboxQueue = memoryQueue(rekordboxDb, {
    applyBatch: (c, ops, ensureClosed, stillQueued) =>
      applyRekordboxBatch(c, ops, { ensureClosed, stillQueued, sessionBackup: async () => {} }),
    ordered: true,
  })
  const traktorQueue = memoryQueue(traktorNml, {
    applyBatch: (nml, ops, ensureClosed, stillQueued) =>
      applyTraktorBatch(nml, ops, {
        ensureClosed,
        stillQueued,
        session: createSessionBackup({}),
        bootVolume: BOOT,
      }),
    addsTracks: false,
  })
  const queues = { rekordbox: rekordboxQueue, traktor: traktorQueue } as Record<
    string,
    RekordboxQueue
  >
  const reads = {
    rekordbox: rekordboxRead(
      () => rekordboxDb,
      () => rekordboxDb,
      {},
    ),
    traktor: traktorRead(() => traktorNml, { bootVolume: () => BOOT }),
  }
  const edits = {
    rekordbox: askedPaths(
      rekordboxEdit(() => rekordboxDb, { isRunning: async () => false, queue: rekordboxQueue }),
    ),
    traktor: askedPaths(
      traktorEdit({
        collection: () => traktorNml,
        queue: traktorQueue,
        isRunning: async () => false,
      }),
    ),
  }
  const table = {
    rekordbox: { read: reads.rekordbox, edit: edits.rekordbox.edit },
    traktor: { read: reads.traktor, edit: edits.traktor.edit },
  } as Partial<DjMainTable> as DjMainTable
  const store = createSmartListStore(join(dir, `${own}-lists.json`))
  const index = createTagIndex(join(dir, `${own}-index.json`), {
    stamp: async (path) => {
      try {
        const { mtimeMs, size } = await stat(path)
        return `${mtimeMs}:${size}`
      } catch {
        return null
      }
    },
    read: async (path) => {
      const meta = await readMeta(path)
      return meta.failed || meta.missing ? null : meta.tags
    },
  })
  const sync = createSmartSync({
    store,
    index,
    table,
    enabled: () => ['rekordbox', 'traktor'],
    separators: () => ({ grouping: ' / ', genre: ', ' }),
    createdIdOf: (program, opId) => createdIdInQueue(queues[program], opId),
    dropQueued: (program, opId) => queues[program].drop(opId),
    editsQueued: () => false,
    changed: () => {},
    indexed: () => {},
    now: () => new Date(),
  })
  return { reads, edits, store, sync }
}

// The sync is tested piece by piece against fakes; only the real writers show that what it
// asks for lands in each program's own file the way that program reads it back.
describe('smart lists on real rekordbox and Traktor collections', () => {
  it('fills each program with the tracks of its own collection that match, and follows a grouping changed on disk', async () => {
    const { reads, edits, store, sync } = realPrograms('grouping')
    const list = store.save({
      name: 'Bases',
      match: 'all',
      rules: [{ field: 'grouping', op: 'has', value: 'Bases' }],
    })

    await sync.run()

    expect(await tracksIn(reads.rekordbox, 'Bases')).toEqual(
      pathsOf('both', 'bases', 'onlyRekordbox'),
    )
    expect(await tracksIn(reads.traktor, 'Bases')).toEqual(pathsOf('both', 'bases', 'onlyTraktor'))
    expect(store.get(list.id)?.links).toEqual({
      rekordbox: { playlistId: expect.any(String) },
      traktor: { playlistId: expect.any(String) },
    })

    setGrouping(paths.melody, 'Melodía / Bases')
    setGrouping(paths.bases, 'Melodía')
    await sync.run(undefined, 'all')

    expect(await tracksIn(reads.rekordbox, 'Bases')).toEqual(
      pathsOf('both', 'melody', 'onlyRekordbox'),
    )
    expect(await tracksIn(reads.traktor, 'Bases')).toEqual(pathsOf('both', 'melody', 'onlyTraktor'))

    expect(edits.rekordbox.asked.filter((p) => !pathsOf(...IN_REKORDBOX).includes(p))).toEqual([])
    expect(edits.traktor.asked.filter((p) => !pathsOf(...IN_TRAKTOR).includes(p))).toEqual([])
    const held = async (read: DjReadMain): Promise<string[]> =>
      ((await read.collection?.()) ?? []).flatMap((t) => (t.path ? [t.path] : [])).sort()
    expect(await held(reads.rekordbox)).toEqual(pathsOf(...IN_REKORDBOX))
    expect(await held(reads.traktor)).toEqual(pathsOf(...IN_TRAKTOR))
  }, 60_000)

  // Each program counts its own plays and changes them while the DJ plays, with no file touched.
  it('fills each program by its own plays, and follows the ones a night adds', async () => {
    const setPlays = (rekordbox: Partial<Record<Name, number>>, traktor: typeof rekordbox) => {
      const db = openRekordboxDb(rekordboxDb)
      if (!db) throw new Error('no rekordbox collection')
      for (const [name, plays] of Object.entries(rekordbox))
        db.prepare('UPDATE djmdContent SET DJPlayCount = ? WHERE Title = ?').run(plays, name)
      db.close()
      let nml = readFileSync(traktorNml, 'utf8')
      for (const [name, plays] of Object.entries(traktor)) {
        const entry = new RegExp(`(<ENTRY TITLE="${name}\\.mp3"[^]*?<INFO)(?: PLAYCOUNT="\\d+")?`)
        expect(nml).toMatch(entry)
        nml = nml.replace(entry, `$1 PLAYCOUNT="${plays}"`)
      }
      writeFileSync(traktorNml, nml)
    }
    for (const name of ['both', 'bases', 'onlyRekordbox', 'onlyTraktor'] as const)
      setGrouping(paths[name], 'Bases')
    setGrouping(paths.melody, 'Melodía')
    setPlays({ both: 5, bases: 3, melody: 9 }, { both: 1, bases: 8, melody: 9 })
    const { reads, store, sync } = realPrograms('plays')
    const bases = { field: 'grouping', op: 'has', value: 'Bases' } as const
    store.save({
      name: 'Played',
      match: 'all',
      rules: [bases, { field: SMART_PLAYS_FIELD, op: 'gt', value: '3' }],
    })
    store.save({
      name: 'Never played',
      match: 'all',
      rules: [bases, { field: SMART_PLAYS_FIELD, op: 'eq', value: '0' }],
    })

    await sync.run()

    expect(await tracksIn(reads.rekordbox, 'Played')).toEqual(pathsOf('both'))
    expect(await tracksIn(reads.traktor, 'Played')).toEqual(pathsOf('bases'))
    expect(await tracksIn(reads.rekordbox, 'Never played')).toEqual(pathsOf('onlyRekordbox'))
    expect(await tracksIn(reads.traktor, 'Never played')).toEqual(pathsOf('onlyTraktor'))

    setPlays({ bases: 4, onlyRekordbox: 1 }, { both: 4, onlyTraktor: 1 })
    await sync.run()

    expect(await tracksIn(reads.rekordbox, 'Played')).toEqual(pathsOf('both', 'bases'))
    expect(await tracksIn(reads.traktor, 'Played')).toEqual(pathsOf('both', 'bases'))
    expect(await tracksIn(reads.rekordbox, 'Never played')).toEqual([])
    expect(await tracksIn(reads.traktor, 'Never played')).toEqual([])
  }, 60_000)
})
