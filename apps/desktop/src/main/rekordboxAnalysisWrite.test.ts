import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import log from 'electron-log/main'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { emptyMetadata } from '../shared/metadata'
import { tree } from './folderTreeFixture'
import { applyAnalysisRow, isRekordbox7 } from './rekordboxAnalysisWrite'
import { openRekordboxDb } from './rekordboxDb'
import { rekordboxMetaFrom } from './rekordboxMetadata'
import { EditRefused } from './rekordboxPlaylistEdit'
import {
  ORGANISE_FIXTURE,
  type PlaylistFixture,
  TWIN_PATHS,
  writeRekordboxPlaylistFixture,
} from './rekordboxPlaylistsFixture'
import type { AnalysisOp, CommentOp, TrackOp } from './rekordboxQueueOps'

vi.mock('./rekordboxProcess', () => ({ isRekordboxRunning: vi.fn(async () => false) }))

import { applyRekordboxBatch } from './rekordboxPlaylistWrite'

const NOW = new Date('2026-12-08T19:00:00.000Z')
const STAMP = '2026-12-08 19:00:00.000 +00:00'
const LANG_7 = '/Applications/rekordbox 7/rekordbox.app/Contents/Resources/language/'
const LANG_6 = '/Applications/rekordbox 6/rekordbox.app/Contents/Resources/language/'
const UUID = 'a1b2c3d4-5e6f-4a0b-8c1d-2e3f4a5b6c7d'
const UUID_2 = 'a1bfeed0-0000-4000-8000-000000000104'
const DATA_PATH = '/PIONEER/USBANLZ/a1b/2c3d4-5e6f-4a0b-8c1d-2e3f4a5b6c7d/ANLZ0000.DAT'
const NAMES = ['ANLZ0000.DAT', 'ANLZ0000.EXT', 'ANLZ0000.2EX']
const KEY = { camelot: '8A', name: 'Am' }

type Row = Record<string, string | number | null>

interface Setup {
  langPath?: string | null
  keys?: PlaylistFixture['keys']
  row?: Partial<PlaylistFixture['content'][number]>
  // Another track's analysis already under the same {UUID[0:3]} folder.
  sibling?: boolean
  // 'bare': the share folder holds no PIONEER yet; 'none': there is no share folder at all.
  share?: 'bare' | 'none'
  // The second track's UUID, by default under the same {UUID[0:3]} folder as the first.
  uuid2?: string
}

async function collection(setup: Setup = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'surco-rbanlz-'))
  const path = join(dir, 'master.db')
  const audio = join(dir, 'Gowan.wav')
  const second = join(dir, 'Vacation.wav')
  writeFileSync(audio, Buffer.alloc(1000, 1))
  writeFileSync(second, Buffer.alloc(800, 2))
  const content = ORGANISE_FIXTURE.content.map((c) => {
    if (c.ID === '103')
      return { ...c, FolderPath: audio, UUID, BPM: 12000, KeyID: '77', ...setup.row }
    if (c.ID === '104') return { ...c, FolderPath: second, UUID: setup.uuid2 ?? UUID_2 }
    return c
  })
  const langPath = setup.langPath === undefined ? LANG_7 : setup.langPath
  writeRekordboxPlaylistFixture(path, {
    ...ORGANISE_FIXTURE,
    content,
    keys: setup.keys ?? [],
    ...(langPath !== null && { langPath }),
  })
  const share = join(dir, 'share')
  if (setup.share === 'bare') mkdirSync(share)
  else if (setup.share !== 'none') mkdirSync(join(share, 'PIONEER/USBANLZ'), { recursive: true })
  if (setup.sibling) {
    mkdirSync(join(share, 'PIONEER/USBANLZ/a1b/other'), { recursive: true })
    writeFileSync(join(share, 'PIONEER/USBANLZ/a1b/other/ANLZ0000.DAT'), 'theirs')
  }
  const own = join(dir, 'own', 'abc')
  const own2 = join(dir, 'own', 'def')
  for (const [at, tag] of [
    [own, 'gowan'],
    [own2, 'vacation'],
  ]) {
    mkdirSync(at, { recursive: true })
    for (const name of NAMES) writeFileSync(join(at, name), `${tag} ${name}`)
  }
  return { dir, path, audio, second, share, own, own2 }
}

function op(c: { audio: string; own: string }, over: Partial<AnalysisOp> = {}): AnalysisOp {
  const st = statSync(c.audio)
  return {
    id: 'a',
    kind: 'analysis',
    contentId: '103',
    path: c.audio,
    label: 'Gowan',
    size: st.size,
    mtimeMs: st.mtimeMs,
    bpm: 128,
    key: KEY,
    dir: c.own,
    ...over,
  }
}

const comment = (): CommentOp => ({
  id: 'c',
  kind: 'comment',
  contentId: '101',
  path: '/Volumes/Public/Music/Night Train.aiff',
  label: 'Night Train',
  count: '32',
  mode: 'prepend',
})

const addOp = (path: string): TrackOp => ({
  id: 't',
  kind: 'track',
  path,
  label: 'Bam Bam',
  facts: {
    path,
    fileType: 11,
    fileSize: 100,
    inode: '12345',
    createdMs: NOW.getTime(),
    durationSec: 300,
    sampleRate: 44100,
    bitDepth: 16,
    bitRateKbps: 1411,
    meta: rekordboxMetaFrom({ ...emptyMetadata(), title: 'Bam Bam' }),
  },
  wanted: [],
  known: [],
  stamps: {},
  add: true,
})

const deps = (over = {}) => ({
  ensureClosed: vi.fn(async () => true),
  sessionBackup: vi.fn(async () => {}),
  now: () => NOW,
  ...TWIN_PATHS,
  ...over,
})

function read<T>(path: string, sql: string, ...args: string[]): T[] {
  const db = openRekordboxDb(path, { readonly: true })
  if (!db) throw new Error('did not open')
  try {
    return db.prepare(sql).all(...args) as T[]
  } finally {
    db.close()
  }
}

const rowOf = (path: string, id = '103'): Row =>
  read<Row>(
    path,
    `SELECT BPM, KeyID, AnalysisDataPath, Analysed, rb_local_usn, updated_at, BitRate,
       AnalysisUpdated, TrackInfoUpdated, Commnt FROM djmdContent WHERE ID = ?`,
    id,
  )[0]

const keysOf = (path: string) =>
  read<Row>(path, 'SELECT ID, ScaleName, Seq, UUID, rb_local_usn, created_at FROM djmdKey')

// Every entry under a folder with its bytes, so a test can tell the tree is exactly as it was.
// The share folder rekordbox reads and Surco's own analyses, both exactly as they were.
const disk = (c: { dir: string; share: string }) => ({
  share: existsSync(c.share) ? tree(c.share) : null,
  own: tree(join(c.dir, 'own')),
})

const vacation = (c: { second: string; own2: string }, over: Partial<AnalysisOp> = {}) =>
  op({ audio: c.second, own: c.own2 }, { id: 'b', contentId: '104', label: 'Vacation', ...over })

const errors = () => vi.spyOn(log, 'error')

afterEach(() => {
  vi.restoreAllMocks()
})

function dropKeys(path: string): void {
  const db = openRekordboxDb(path)
  if (!db) throw new Error('did not open')
  db.exec('DROP TABLE djmdKey')
  db.close()
}

function placeAnalysis(c: { share: string; own: string }, change?: (target: string) => void) {
  const target = join(c.share, DATA_PATH, '..')
  mkdirSync(target, { recursive: true })
  for (const name of NAMES) writeFileSync(join(target, name), readFileSync(join(c.own, name)))
  change?.(target)
  return target
}

const mtimes = (target: string) => NAMES.map((name) => statSync(join(target, name)).mtimeMs)

const stale = (id = 'a') => ({ id, applied: false, reason: 'stale', notices: [] })

describe('handing Surco’s own analysis to rekordbox', () => {
  it('writes the analysis of a track rekordbox has not analysed', async () => {
    const c = await collection()
    const result = await applyRekordboxBatch(c.path, [op(c)], deps())
    expect(result).toEqual({
      ok: true,
      wrote: true,
      outcomes: [{ id: 'a', applied: true, notices: [], analysisPath: DATA_PATH }],
    })
    const row = rowOf(c.path)
    expect(row).toMatchObject({
      BPM: 12800,
      AnalysisDataPath: DATA_PATH,
      Analysed: 105,
      updated_at: STAMP,
      AnalysisUpdated: null,
      TrackInfoUpdated: null,
    })
    expect(Number(row.rb_local_usn)).toBeGreaterThan(500)
    const target = join(c.share, DATA_PATH, '..')
    expect(readdirSync(target).sort()).toEqual([...NAMES].sort())
    for (const name of NAMES)
      expect(readFileSync(join(target, name)).equals(readFileSync(join(c.own, name)))).toBe(true)
    expect(existsSync(join(c.own, 'ANLZ0000.DAT'))).toBe(true)
  })

  it('writes it into a {UUID[0:3]} folder another track already uses, without touching that track', async () => {
    const c = await collection({ sibling: true })
    const result = await applyRekordboxBatch(c.path, [op(c)], deps())
    expect(result.ok && result.outcomes[0]).toMatchObject({ applied: true })
    expect(readFileSync(join(c.share, 'PIONEER/USBANLZ/a1b/other/ANLZ0000.DAT'), 'utf8')).toBe(
      'theirs',
    )
  })

  it.each([
    ['in its own folder', DATA_PATH, 105],
    ['elsewhere, with no Analysed flag', '/PIONEER/USBANLZ/fff/0000-rekordbox/ANLZ0000.DAT', null],
  ] as const)('leaves a track rekordbox analysed first as it was (%s)', async (_, at, flag) => {
    const c = await collection({
      row: { AnalysisDataPath: at, ...(flag !== null && { Analysed: flag }) },
    })
    const target = join(c.share, at, '..')
    mkdirSync(target, { recursive: true })
    for (const name of NAMES) writeFileSync(join(target, name), `rekordbox ${name}`)
    const before = disk(c)
    const row = rowOf(c.path)
    const result = await applyRekordboxBatch(c.path, [op(c)], deps())
    expect(result).toEqual({ ok: true, wrote: false, outcomes: [stale()] })
    expect(disk(c)).toEqual(before)
    expect(rowOf(c.path)).toEqual(row)
  })

  it('leaves a track rekordbox marked analysed alone even with no analysis file named', async () => {
    const c = await collection({ row: { Analysed: 105 } })
    const before = disk(c)
    const result = await applyRekordboxBatch(c.path, [op(c)], deps())
    expect(result.ok && result.outcomes).toEqual([stale()])
    expect(disk(c)).toEqual(before)
  })

  it('writes the analysis of a track Surco added, which rekordbox leaves at Analysed 0', async () => {
    const c = await collection({ row: { Analysed: 0 } })
    const result = await applyRekordboxBatch(c.path, [op(c)], deps())
    expect(result.ok && result.outcomes[0]).toMatchObject({ applied: true })
    expect(rowOf(c.path).Analysed).toBe(105)
  })

  it('leaves an analysis folder that already exists untouched', async () => {
    const c = await collection()
    const target = join(c.share, DATA_PATH, '..')
    mkdirSync(target, { recursive: true })
    writeFileSync(join(target, 'keep'), 'someone else')
    const before = disk(c)
    const row = rowOf(c.path)
    const result = await applyRekordboxBatch(c.path, [op(c)], deps())
    expect(result.ok && result.outcomes).toEqual([stale()])
    expect(disk(c)).toEqual(before)
    expect(rowOf(c.path)).toEqual(row)
  })

  it.each([
    ['size', { size: 999 }],
    ['date', { mtimeMs: 1 }],
  ] as const)('drops the analysis of a file that changed since (%s)', async (_, over) => {
    const c = await collection()
    const before = disk(c)
    const result = await applyRekordboxBatch(c.path, [op(c, over)], deps())
    expect(result.ok && result.outcomes).toEqual([stale()])
    expect(disk(c)).toEqual(before)
  })

  it('drops the analysis of a file that is gone', async () => {
    const c = await collection()
    const gone = op(c)
    unlinkSync(c.audio)
    const before = disk(c)
    const result = await applyRekordboxBatch(c.path, [gone], deps())
    expect(result.ok && result.outcomes).toEqual([stale()])
    expect(disk(c)).toEqual(before)
  })

  it('drops the analysis of a track repointed to another file', async () => {
    const c = await collection()
    const other = op({ audio: c.second, own: c.own })
    const before = disk(c)
    const result = await applyRekordboxBatch(c.path, [other], deps())
    expect(result.ok && result.outcomes).toEqual([stale()])
    expect(disk(c)).toEqual(before)
  })

  it.each([
    ['deleted', { deleted: true }],
    ['missing', null],
  ] as const)('drops the analysis of a track no longer in the collection (%s)', async (_, row) => {
    const c = await collection(row ? { row } : {})
    const before = disk(c)
    const result = await applyRekordboxBatch(
      c.path,
      [op(c, row ? {} : { contentId: '999' })],
      deps(),
    )
    expect(result.ok && result.outcomes).toEqual([stale()])
    expect(disk(c)).toEqual(before)
  })

  it.each(['ANLZ0000.DAT', 'ANLZ0000.EXT', 'ANLZ0000.2EX'])(
    'drops an analysis whose %s is missing or empty in Surco’s folder',
    async (name) => {
      for (const empty of [false, true]) {
        const c = await collection()
        if (empty) writeFileSync(join(c.own, name), '')
        else mkdirSync(join(c.dir, 'elsewhere'))
        const own = empty ? c.own : join(c.dir, 'elsewhere')
        const before = disk(c)
        const result = await applyRekordboxBatch(c.path, [op({ audio: c.audio, own })], deps())
        expect(result.ok && result.outcomes).toEqual([stale()])
        expect(disk(c)).toEqual(before)
      }
    },
  )

  it.each([
    ['rekordbox 6', LANG_6],
    ['no LangPath', null],
  ] as const)('writes nothing into a rekordbox 6 collection (%s)', async (_, langPath) => {
    const c = await collection({ langPath })
    const before = disk(c)
    const row = rowOf(c.path)
    const result = await applyRekordboxBatch(c.path, [op(c)], deps())
    expect(result).toEqual({ ok: true, wrote: false, outcomes: [stale()] })
    expect(disk(c)).toEqual(before)
    expect(rowOf(c.path)).toEqual(row)
  })

  it('tells a rekordbox 7 collection from one without agentRegistry', async () => {
    const c = await collection()
    const db = openRekordboxDb(c.path)
    if (!db) throw new Error('did not open')
    try {
      expect(isRekordbox7(db)).toBe(true)
      db.exec('DROP TABLE agentRegistry')
      expect(isRekordbox7(db)).toBe(false)
    } finally {
      db.close()
    }
  })

  it('leaves no folder behind when the files cannot be written, and the rest of the batch still applies', async () => {
    const c = await collection()
    const usbanlz = join(c.share, 'PIONEER/USBANLZ')
    const before = disk(c)
    chmodSync(usbanlz, 0o555)
    let result: Awaited<ReturnType<typeof applyRekordboxBatch>>
    try {
      result = await applyRekordboxBatch(c.path, [op(c), comment()], deps())
    } finally {
      chmodSync(usbanlz, 0o755)
    }
    expect(result.ok && result.outcomes).toEqual([
      { id: 'a', applied: false, reason: 'write-failed', notices: [] },
      { id: 'c', applied: true, notices: [] },
    ])
    expect(disk(c)).toEqual(before)
    expect(rowOf(c.path).Analysed).toBe(null)
    expect(rowOf(c.path, '101').Commnt).toContain('32')
  })

  it('removes what it wrote when a file fails half-way, down to the {UUID[0:3]} folder it made', async () => {
    const c = await collection()
    const ext = join(c.own, 'ANLZ0000.EXT')
    const before = disk(c)
    chmodSync(ext, 0o000)
    let result: Awaited<ReturnType<typeof applyRekordboxBatch>>
    try {
      result = await applyRekordboxBatch(c.path, [op(c), comment()], deps())
    } finally {
      chmodSync(ext, 0o644)
    }
    expect(result.ok && result.outcomes).toEqual([
      { id: 'a', applied: false, reason: 'write-failed', notices: [] },
      { id: 'c', applied: true, notices: [] },
    ])
    expect(disk(c)).toEqual(before)
  })

  it('makes the whole folder chain in a share folder rekordbox never analysed into', async () => {
    const c = await collection({ share: 'bare' })
    const result = await applyRekordboxBatch(c.path, [op(c)], deps())
    expect(result.ok && result.outcomes).toEqual([
      { id: 'a', applied: true, notices: [], analysisPath: DATA_PATH },
    ])
    expect(readdirSync(join(c.share, DATA_PATH, '..')).sort()).toEqual([...NAMES].sort())
  })

  it('takes back the whole folder chain it made when a file fails after it', async () => {
    const c = await collection({ share: 'bare' })
    const ext = join(c.own, 'ANLZ0000.EXT')
    const before = disk(c)
    chmodSync(ext, 0o000)
    let result: Awaited<ReturnType<typeof applyRekordboxBatch>>
    try {
      result = await applyRekordboxBatch(c.path, [op(c)], deps())
    } finally {
      chmodSync(ext, 0o644)
    }
    expect(result.ok && result.outcomes).toEqual([
      { id: 'a', applied: false, reason: 'write-failed', notices: [] },
    ])
    expect(disk(c)).toEqual(before)
  })

  it('removes only its own folders when it fails beside another track’s analysis', async () => {
    const c = await collection()
    mkdirSync(join(c.share, 'PIONEER/USBANLZ/fff/other'), { recursive: true })
    writeFileSync(join(c.share, 'PIONEER/USBANLZ/fff/other/ANLZ0000.DAT'), 'theirs')
    const ext = join(c.own, 'ANLZ0000.EXT')
    const before = disk(c)
    chmodSync(ext, 0o000)
    try {
      await applyRekordboxBatch(c.path, [op(c)], deps())
    } finally {
      chmodSync(ext, 0o644)
    }
    expect(disk(c)).toEqual(before)
  })

  it('makes no share folder of its own when the collection has none', async () => {
    const c = await collection({ share: 'none' })
    const result = await applyRekordboxBatch(c.path, [op(c)], deps())
    expect(result.ok && result.outcomes).toEqual([
      { id: 'a', applied: false, reason: 'write-failed', notices: [] },
    ])
    expect(existsSync(c.share)).toBe(false)
  })

  it('removes its files when its own row write fails, and the rest of the batch still applies', async () => {
    const c = await collection()
    const db = openRekordboxDb(c.path)
    if (!db) throw new Error('did not open')
    db.exec('DROP TABLE djmdKey')
    db.close()
    const before = disk(c)
    const result = await applyRekordboxBatch(c.path, [op(c), comment()], deps())
    expect(result.ok && result.outcomes).toEqual([
      { id: 'a', applied: false, reason: 'write-failed', notices: [] },
      { id: 'c', applied: true, notices: [] },
    ])
    expect(disk(c)).toEqual(before)
    expect(rowOf(c.path)).toMatchObject({ Analysed: null, AnalysisDataPath: '', BPM: 12000 })
  })

  it('removes its files when the batch rolls back', async () => {
    const c = await collection({ sibling: true })
    const second = op(
      { audio: c.second, own: c.own2 },
      { id: 'b', contentId: '104', label: 'Vacation' },
    )
    const before = disk(c)
    const row = rowOf(c.path)
    const result = await applyRekordboxBatch(
      c.path,
      [op(c), second],
      deps({
        onWrite: () => {
          expect(existsSync(join(c.share, DATA_PATH))).toBe(true)
          throw new Error('disk full')
        },
      }),
    )
    expect(result).toEqual({ ok: false, reason: 'write-failed' })
    expect(disk(c)).toEqual(before)
    expect(rowOf(c.path)).toEqual(row)
  })

  describe('a batch whose analyses share folders they made', () => {
    it.each([
      ['one {UUID[0:3]} prefix', UUID_2],
      ['two prefixes', 'fffeed00-0000-4000-8000-000000000104'],
    ])('takes back every folder on a rollback when the two share %s', async (_, uuid2) => {
      const c = await collection({ share: 'bare', uuid2 })
      const before = disk(c)
      const error = errors()
      const result = await applyRekordboxBatch(
        c.path,
        [op(c), vacation(c)],
        deps({
          onWrite: () => {
            throw new Error('disk full')
          },
        }),
      )
      expect(result).toEqual({ ok: false, reason: 'write-failed' })
      expect(disk(c)).toEqual(before)
      expect(error).not.toHaveBeenCalled()
    })

    it('takes back the shared folders once the second analysis fails too', async () => {
      const c = await collection({ share: 'bare' })
      dropKeys(c.path)
      const before = disk(c)
      const error = errors()
      const result = await applyRekordboxBatch(c.path, [op(c), vacation(c, { key: KEY })], deps())
      expect(result.ok && result.outcomes).toEqual([
        { id: 'a', applied: false, reason: 'write-failed', notices: [] },
        { id: 'b', applied: false, reason: 'write-failed', notices: [] },
      ])
      expect(disk(c)).toEqual(before)
      expect(error).not.toHaveBeenCalled()
    })

    it('keeps exactly the folders of the analysis that applied when the other failed', async () => {
      const c = await collection({ share: 'bare' })
      dropKeys(c.path)
      const error = errors()
      const result = await applyRekordboxBatch(c.path, [op(c), vacation(c, { key: null })], deps())
      expect(result.ok && result.outcomes).toEqual([
        { id: 'a', applied: false, reason: 'write-failed', notices: [] },
        {
          id: 'b',
          applied: true,
          notices: [],
          analysisPath: '/PIONEER/USBANLZ/a1b/feed0-0000-4000-8000-000000000104/ANLZ0000.DAT',
        },
      ])
      const own = 'PIONEER/USBANLZ/a1b/feed0-0000-4000-8000-000000000104'
      expect(Object.keys(tree(c.share))).toEqual([
        'PIONEER/',
        'PIONEER/USBANLZ/',
        'PIONEER/USBANLZ/a1b/',
        `${own}/`,
        `${own}/ANLZ0000.2EX`,
        `${own}/ANLZ0000.DAT`,
        `${own}/ANLZ0000.EXT`,
      ])
      expect(error).not.toHaveBeenCalled()
    })
  })

  it('warns when a rollback finds something foreign in a folder the batch made', async () => {
    const c = await collection({ share: 'bare' })
    const warn = vi.spyOn(log, 'warn')
    const error = errors()
    const prefix = join(c.share, 'PIONEER/USBANLZ/a1b')
    await applyRekordboxBatch(
      c.path,
      [op(c)],
      deps({
        onWrite: () => {
          writeFileSync(join(prefix, 'foreign'), 'not Surco’s')
          throw new Error('disk full')
        },
      }),
    )
    expect(readFileSync(join(prefix, 'foreign'), 'utf8')).toBe('not Surco’s')
    expect(existsSync(join(c.share, DATA_PATH))).toBe(false)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(prefix))
    expect(error).not.toHaveBeenCalled()
  })

  describe('an analysis Surco wrote in a batch that never committed', () => {
    it('adopts it as it is and applies the row', async () => {
      const c = await collection()
      const target = placeAnalysis(c)
      const before = disk(c)
      const times = mtimes(target)
      const result = await applyRekordboxBatch(c.path, [op(c)], deps())
      expect(result.ok && result.outcomes).toEqual([
        { id: 'a', applied: true, notices: [], analysisPath: DATA_PATH },
      ])
      expect(rowOf(c.path)).toMatchObject({ AnalysisDataPath: DATA_PATH, Analysed: 105 })
      expect(disk(c)).toEqual(before)
      expect(mtimes(target)).toEqual(times)
    })

    it('refuses one that differs by a byte, and leaves it alone', async () => {
      const c = await collection()
      placeAnalysis(c, (target) => {
        const dat = readFileSync(join(target, 'ANLZ0000.DAT'))
        dat[0] ^= 1
        writeFileSync(join(target, 'ANLZ0000.DAT'), dat)
      })
      const before = disk(c)
      const result = await applyRekordboxBatch(c.path, [op(c)], deps())
      expect(result.ok && result.outcomes).toEqual([stale()])
      expect(disk(c)).toEqual(before)
    })

    // Finder drops a .DS_Store into any folder the DJ opens; it says nothing about the analysis.
    it('adopts it with a .DS_Store beside the three files, and leaves that file alone', async () => {
      const c = await collection()
      placeAnalysis(c, (target) => writeFileSync(join(target, '.DS_Store'), 'finder'))
      const before = disk(c)
      const result = await applyRekordboxBatch(c.path, [op(c)], deps())
      expect(result.ok && result.outcomes).toEqual([
        { id: 'a', applied: true, notices: [], analysisPath: DATA_PATH },
      ])
      expect(rowOf(c.path)).toMatchObject({ AnalysisDataPath: DATA_PATH, Analysed: 105 })
      expect(disk(c)).toEqual(before)
    })

    it('still refuses one with a .DS_Store whose files differ by a byte', async () => {
      const c = await collection()
      placeAnalysis(c, (target) => {
        writeFileSync(join(target, '.DS_Store'), 'finder')
        const ext = readFileSync(join(target, 'ANLZ0000.EXT'))
        ext[0] ^= 1
        writeFileSync(join(target, 'ANLZ0000.EXT'), ext)
      })
      const before = disk(c)
      const result = await applyRekordboxBatch(c.path, [op(c)], deps())
      expect(result.ok && result.outcomes).toEqual([stale()])
      expect(disk(c)).toEqual(before)
    })

    it('refuses one that holds a fourth file, and leaves it alone', async () => {
      const c = await collection()
      placeAnalysis(c, (target) => writeFileSync(join(target, 'ANLZ0000.3EX'), 'phrases'))
      const before = disk(c)
      const result = await applyRekordboxBatch(c.path, [op(c)], deps())
      expect(result.ok && result.outcomes).toEqual([stale()])
      expect(disk(c)).toEqual(before)
    })

    it.each([
      ['folder', (target: string) => target],
      ['EXT file', (target: string) => join(target, 'ANLZ0000.EXT')],
    ])('refuses one whose %s cannot be read, and the rest of the batch applies', async (_, at) => {
      const c = await collection()
      const locked = at(placeAnalysis(c))
      const before = disk(c)
      chmodSync(locked, 0o000)
      let result: Awaited<ReturnType<typeof applyRekordboxBatch>>
      try {
        result = await applyRekordboxBatch(c.path, [op(c), comment()], deps())
      } finally {
        chmodSync(locked, lstatSync(locked).isDirectory() ? 0o755 : 0o644)
      }
      expect(result.ok && result.outcomes).toEqual([
        stale(),
        { id: 'c', applied: true, notices: [] },
      ])
      expect(disk(c)).toEqual(before)
      expect(rowOf(c.path).Analysed).toBe(null)
    })

    it('refuses an analysis whose own folder cannot be read, and the rest of the batch applies', async () => {
      const c = await collection()
      const before = disk(c)
      chmodSync(c.own, 0o000)
      let result: Awaited<ReturnType<typeof applyRekordboxBatch>>
      try {
        result = await applyRekordboxBatch(c.path, [op(c), comment()], deps())
      } finally {
        chmodSync(c.own, 0o755)
      }
      expect(result.ok && result.outcomes).toEqual([
        stale(),
        { id: 'c', applied: true, notices: [] },
      ])
      expect(disk(c)).toEqual(before)
    })

    it('keeps an adopted analysis when the batch rolls back', async () => {
      const c = await collection()
      const target = placeAnalysis(c)
      const before = disk(c)
      const result = await applyRekordboxBatch(
        c.path,
        [op(c)],
        deps({
          onWrite: () => {
            throw new Error('disk full')
          },
        }),
      )
      expect(result).toEqual({ ok: false, reason: 'write-failed' })
      expect(disk(c)).toEqual(before)
      expect(readdirSync(target).sort()).toEqual([...NAMES].sort())
    })
  })

  describe('points the key at the collection’s own notation', () => {
    it('finds the key in a collection written in Camelot', async () => {
      const c = await collection({
        keys: [
          { ID: '1', ScaleName: '8A' },
          { ID: '2', ScaleName: '9A' },
        ],
      })
      await applyRekordboxBatch(c.path, [op(c)], deps())
      expect(rowOf(c.path).KeyID).toBe('1')
      expect(keysOf(c.path)).toHaveLength(2)
    })

    it('finds the key in a collection written in names', async () => {
      const c = await collection({
        keys: [
          { ID: '1', ScaleName: 'Am' },
          { ID: '2', ScaleName: 'Em' },
        ],
      })
      await applyRekordboxBatch(c.path, [op(c)], deps())
      expect(rowOf(c.path).KeyID).toBe('1')
      expect(keysOf(c.path)).toHaveLength(2)
    })

    it('takes a row with a stray space around Am for A minor', async () => {
      const c = await collection({ keys: [{ ID: '1', ScaleName: 'Am ' }] })
      await applyRekordboxBatch(c.path, [op(c)], deps())
      expect(rowOf(c.path).KeyID).toBe('1')
      expect(keysOf(c.path)).toHaveLength(1)
    })

    it.each(['AM', 'am', 'a'])(
      'never takes %j for A minor, since its case would have to say the mode',
      async (spelled) => {
        const c = await collection({ keys: [{ ID: '1', ScaleName: spelled }] })
        await applyRekordboxBatch(c.path, [op(c)], deps())
        const keyId = rowOf(c.path).KeyID
        expect(keyId).not.toBe('1')
        expect(keysOf(c.path)).toEqual([
          expect.objectContaining({ ID: '1', ScaleName: spelled }),
          expect.objectContaining({ ID: keyId, ScaleName: 'Am' }),
        ])
      },
    )

    it('takes Abm for G sharp minor', async () => {
      const c = await collection({ keys: [{ ID: '1', ScaleName: 'Abm' }] })
      await applyRekordboxBatch(c.path, [op(c, { key: { camelot: '1A', name: 'G#m' } })], deps())
      expect(rowOf(c.path).KeyID).toBe('1')
      expect(keysOf(c.path)).toHaveLength(1)
    })

    it('takes the first in the table’s order when G#m and Abm are both there', async () => {
      const c = await collection({
        keys: [
          { ID: '1', ScaleName: 'G#m' },
          { ID: '2', ScaleName: 'Abm' },
        ],
      })
      const db = openRekordboxDb(c.path)
      if (!db) throw new Error('did not open')
      db.exec(`UPDATE djmdKey SET Seq = CASE ID WHEN '1' THEN 2 ELSE 1 END`)
      db.close()
      await applyRekordboxBatch(c.path, [op(c, { key: { camelot: '1A', name: 'G#m' } })], deps())
      expect(rowOf(c.path).KeyID).toBe('2')
      expect(keysOf(c.path)).toHaveLength(2)
    })

    it('takes 8a in a Camelot collection for 8A, since there the letter is a ring', async () => {
      const c = await collection({ keys: [{ ID: '1', ScaleName: '8a' }] })
      await applyRekordboxBatch(c.path, [op(c)], deps())
      expect(rowOf(c.path).KeyID).toBe('1')
      expect(keysOf(c.path)).toHaveLength(1)
    })

    it('takes 08A in a Camelot collection for 8A, the same position written with a zero', async () => {
      const c = await collection({ keys: [{ ID: '1', ScaleName: '08A' }] })
      await applyRekordboxBatch(c.path, [op(c)], deps())
      expect(rowOf(c.path).KeyID).toBe('1')
      expect(keysOf(c.path)).toHaveLength(1)
    })

    it('takes a row spelled the other way round the wheel (Dbm for C#m)', async () => {
      const c = await collection({ keys: [{ ID: '1', ScaleName: 'Dbm' }] })
      await applyRekordboxBatch(c.path, [op(c, { key: { camelot: '12A', name: 'C#m' } })], deps())
      expect(rowOf(c.path).KeyID).toBe('1')
      expect(keysOf(c.path)).toHaveLength(1)
    })

    it('adds one row by name when no spelling of the key is there', async () => {
      const c = await collection({ keys: [{ ID: '1', ScaleName: 'Em' }] })
      await applyRekordboxBatch(c.path, [op(c)], deps())
      const keyId = rowOf(c.path).KeyID
      expect(keysOf(c.path)).toEqual([
        expect.objectContaining({ ID: '1', ScaleName: 'Em' }),
        expect.objectContaining({ ID: keyId, ScaleName: 'Am' }),
      ])
    })

    it('adds the Camelot key a Camelot collection lacks, as rekordbox would', async () => {
      const c = await collection({
        keys: [
          { ID: '1', ScaleName: '9A' },
          { ID: '2', ScaleName: 'Am' },
        ],
      })
      await applyRekordboxBatch(c.path, [op(c)], deps())
      const keyId = rowOf(c.path).KeyID
      const added = keysOf(c.path).find((k) => k.ID === keyId)
      expect(added).toMatchObject({ ScaleName: '8A', Seq: 1, created_at: STAMP })
      expect(added?.UUID).toMatch(/^[0-9a-f-]{36}$/)
      expect(Number(added?.rb_local_usn)).toBeGreaterThan(500)
    })

    it('adds the key by name to a collection with no keys yet, rekordbox’s default notation', async () => {
      const c = await collection({ keys: [] })
      await applyRekordboxBatch(c.path, [op(c)], deps())
      const keyId = rowOf(c.path).KeyID
      expect(keysOf(c.path)).toEqual([expect.objectContaining({ ID: keyId, ScaleName: 'Am' })])
    })

    it('leaves the key as it was when Surco found none', async () => {
      const c = await collection({ keys: [{ ID: '77', ScaleName: 'Dm' }] })
      await applyRekordboxBatch(c.path, [op(c, { key: null })], deps())
      expect(rowOf(c.path)).toMatchObject({ KeyID: '77', Analysed: 105 })
      expect(keysOf(c.path)).toHaveLength(1)
    })
  })

  it.each([
    ['a parent folder', '../../../../escape'],
    ['an absolute path', '/tmp/escape-surco'],
    ['nothing', ''],
    ['too short a name', 'a1b'],
  ])('never writes outside the share folder (UUID of %s)', async (_, uuid) => {
    const c = await collection({ row: { UUID: uuid } })
    const before = tree(c.dir)
    const result = await applyRekordboxBatch(c.path, [op(c)], deps())
    expect(result.ok && result.outcomes).toEqual([stale()])
    expect(tree(c.dir)).toEqual(before)
  })

  it('refuses at write time a row rekordbox analysed after the batch was planned', async () => {
    for (const row of [{ AnalysisDataPath: DATA_PATH }, { Analysed: 105 }]) {
      const c = await collection({ row })
      const db = openRekordboxDb(c.path)
      if (!db) throw new Error('did not open')
      try {
        const before = rowOf(c.path)
        expect(() => applyAnalysisRow(db, op(c), DATA_PATH, { now: NOW })).toThrow(EditRefused)
        expect(rowOf(c.path)).toEqual(before)
      } finally {
        db.close()
      }
    }
  })

  it('applies a track add and an analysis in one batch', async () => {
    const c = await collection()
    const added = join(c.dir, 'Bam Bam.wav')
    writeFileSync(added, Buffer.alloc(100))
    const result = await applyRekordboxBatch(c.path, [op(c), addOp(added)], deps())
    expect(result.ok && result.outcomes).toEqual([
      { id: 'a', applied: true, notices: [], analysisPath: DATA_PATH },
      expect.objectContaining({ id: 't', applied: true, added: true }),
    ])
    expect(rowOf(c.path).Analysed).toBe(105)
  })

  it('drops an analysis naming a track the same batch is still adding, leaving the add applied', async () => {
    const c = await collection()
    const added = join(c.dir, 'Bam Bam.wav')
    writeFileSync(added, Buffer.alloc(100))
    const before = disk(c)
    const st = statSync(added)
    const result = await applyRekordboxBatch(
      c.path,
      [
        addOp(added),
        op(c, { contentId: 'not-yet', path: added, size: st.size, mtimeMs: st.mtimeMs }),
      ],
      deps(),
    )
    expect(result.ok && result.outcomes).toEqual([
      expect.objectContaining({ id: 't', applied: true, added: true }),
      stale(),
    ])
    expect(disk(c)).toEqual(before)
  })
})
