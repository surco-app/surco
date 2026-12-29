// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyMetadata } from '../../../shared/metadata'
import type { TrackItem } from '../types'
import { trackSignature } from './dirty'
import { listReviewSource } from './listReviewSource'

const row = (path: string, artist: string, over: Partial<TrackItem> = {}): TrackItem => {
  const meta = { ...emptyMetadata(), title: 'Song', artist }
  return {
    id: path,
    inputPath: path,
    fileName: path,
    listLabel: 'Song',
    query: '',
    status: 'idle',
    meta,
    diskSignature: trackSignature({ meta }),
    ...over,
  }
}
const signed = (title: string, genre: string) =>
  trackSignature({ meta: { ...emptyMetadata(), title, genre } })
let api: Record<string, ReturnType<typeof vi.fn>>
let askToApply: ReturnType<typeof vi.fn>
beforeEach(() => {
  askToApply = vi.fn().mockResolvedValue({})
  api = {
    appleMusicFileEntries: vi.fn().mockResolvedValue({ consulted: true, entries: {} }),
    cancelMusicFileEntries: vi.fn().mockResolvedValue(undefined),
    applyListFixes: vi.fn().mockResolvedValue([]),
    cancelListFixes: vi.fn().mockResolvedValue(undefined),
    onListFixProgress: vi.fn(() => () => {}),
    removeListDuplicates: vi.fn().mockResolvedValue([]),
    onListRemovalPhase: vi.fn(() => () => {}),
    setMusicField: vi.fn().mockResolvedValue('set'),
    scanDamage: vi.fn().mockResolvedValue({ findings: [], unread: [] }),
    repairDamage: vi.fn().mockResolvedValue([]),
  }
  ;(window as unknown as { api: unknown }).api = { ...api, dj: { askToApply } }
})
const source = (rows: TrackItem[], over = {}) =>
  listReviewSource({
    rows: () => rows,
    mac: true,
    launchMusic: () => false,
    onRowsRemoved: vi.fn(),
    ...over,
  })
const hooks = () => ({
  isCancelled: () => false,
  onStep: vi.fn(),
  onDone: vi.fn(),
  onLibraries: vi.fn(),
  onCheckingMusic: vi.fn(),
})
const r = (removeId: string, keepId: string) => ({
  removeId,
  keepId,
  label: 'A - T',
  keepLabel: 'A - T',
})

describe('listReviewSource', () => {
  it('reviews the read rows, counts the rest and asks Music about the read ones only', async () => {
    const s = source(
      [
        row('/m/a.aiff', 'A'),
        row('/m/b.aiff', 'A', { metaReadFailed: true }),
        row('/m/c.aiff', 'A'),
      ],
      { launchMusic: () => true },
    )
    const load = await s.load()
    expect(load).toMatchObject({ skipped: 1, musicConsulted: true })
    expect(load.entries.map((e) => e.id)).toEqual(['/m/a.aiff', '/m/c.aiff'])
    expect(api.appleMusicFileEntries).toHaveBeenCalledWith(
      [
        { path: '/m/a.aiff', title: 'Song' },
        { path: '/m/c.aiff', title: 'Song' },
      ],
      true,
    )
  })

  // The audio joins these after the load: a copy removed without its Music entry known would
  // leave that entry pointing at nothing.
  it('asks Music about two titles only the audio can settle', async () => {
    const byAnn = (title: string) =>
      trackSignature({ meta: { ...emptyMetadata(), title, artist: 'Ann' } })
    const rows = [
      row('/m/a.aiff', 'A', { diskSignature: byAnn('One'), duration: 200 }),
      row('/m/b.aiff', 'A', { diskSignature: byAnn('One (Remix)'), duration: 200 }),
    ]
    await source(rows, { launchMusic: () => true }).load()
    expect(api.appleMusicFileEntries).toHaveBeenCalledWith(
      [
        { path: '/m/a.aiff', title: 'One' },
        { path: '/m/b.aiff', title: 'One (Remix)' },
      ],
      true,
    )
  })

  // A file Music is never asked about would be written without its Music entry following.
  it('asks Music about a track whose fix is one genre of several', async () => {
    const rows = [
      row('/m/a.aiff', 'A', { diskSignature: signed('One', 'Euro-Disco') }),
      row('/m/b.aiff', 'B', { diskSignature: signed('Two', 'Euro-disco; New Beat') }),
    ]
    await source(rows, { genreSeparator: () => '; ' }).load()
    expect(api.appleMusicFileEntries).toHaveBeenCalledWith(
      [
        { path: '/m/a.aiff', title: 'One' },
        { path: '/m/b.aiff', title: 'Two' },
      ],
      false,
    )
  })

  it('never asks Music where there is none', async () => {
    const load = await source([row('/m/a.aiff', 'A')], { mac: false }).load()
    expect(api.appleMusicFileEntries).not.toHaveBeenCalled()
    expect(load.musicConsulted).toBeUndefined()
  })

  // The date added is Music's; a date from the file system would be a different one, and a
  // file Music holds twice has no single date to show.
  it('takes the date added from the one Music entry of a file, and none otherwise', async () => {
    const added = new Date(2025, 8, 25).toISOString()
    api.appleMusicFileEntries.mockResolvedValue({
      consulted: true,
      entries: {
        '/m/a.aiff': [{ persistentId: 'A1', label: 'A - Song', dateAdded: added }],
        '/m/b.aiff': [
          { persistentId: 'B1', label: 'A - Song', dateAdded: added },
          { persistentId: 'B2', label: 'A - Song', dateAdded: added },
        ],
      },
    })
    const load = await source([
      row('/m/a.aiff', 'A'),
      row('/m/b.aiff', 'A'),
      row('/m/c.aiff', 'A'),
    ]).load()
    expect(load.entries.map((e) => e.dateAdded)).toEqual([added, undefined, undefined])
  })

  // Several entries on one file: correcting one at random could leave the other wrong.
  it('names a Music entry for a write only when the file has exactly one', async () => {
    api.appleMusicFileEntries.mockResolvedValue({
      consulted: true,
      entries: {
        '/m/a.aiff': [{ persistentId: 'A1', label: 'x' }],
        '/m/b.aiff': [
          { persistentId: 'B1', label: 'x' },
          { persistentId: 'B2', label: 'x' },
        ],
      },
    })
    const s = source([row('/m/a.aiff', 'Dj Lara'), row('/m/b.aiff', 'Dj Lara')])
    await s.load()
    const fix = (id: string) => ({ id, field: 'artist' as const, from: 'Dj Lara', to: 'DJ Lara' })
    await s.applyFixes([fix('/m/a.aiff'), fix('/m/b.aiff')])
    expect(api.applyListFixes).toHaveBeenCalledWith(
      expect.objectContaining({
        fixes: [fix('/m/a.aiff'), fix('/m/b.aiff')],
        music: { '/m/a.aiff': 'A1' },
      }),
    )
    expect(s.inMusic?.('/m/b.aiff')).toBe(true)
    expect(s.inMusic?.('/m/c.aiff')).toBe(false)
  })

  it('tells main which Music entries a removed copy and its kept copy have', async () => {
    api.appleMusicFileEntries.mockResolvedValue({
      consulted: true,
      entries: {
        '/m/old.aiff': [{ persistentId: 'OLD', label: 'A - T' }],
        '/m/keep.aiff': [{ persistentId: 'KEEP', label: 'A - T' }],
        '/m/twice.aiff': [
          { persistentId: 'T1', label: 'A - T' },
          { persistentId: 'T2', label: 'A - T' },
        ],
      },
    })
    const s = source([
      row('/m/old.aiff', 'A'),
      row('/m/keep.aiff', 'A'),
      row('/m/twice.aiff', 'A'),
      row('/m/free.aiff', 'A'),
    ])
    await s.load()
    await s.removeCopies(
      [
        r('/m/old.aiff', '/m/keep.aiff'),
        r('/m/twice.aiff', '/m/keep.aiff'),
        r('/m/old.aiff', '/m/free.aiff'),
        r('/m/free.aiff', '/m/keep.aiff'),
      ],
      hooks(),
    )
    expect(api.removeListDuplicates).toHaveBeenCalledWith([
      {
        from: '/m/old.aiff',
        to: '/m/keep.aiff',
        label: 'A - T',
        music: { removePid: 'OLD', label: 'A - T', keep: { persistentId: 'KEEP', label: 'A - T' } },
      },
      { from: '/m/twice.aiff', to: '/m/keep.aiff', label: 'A - T', music: 'ambiguous' },
      {
        from: '/m/old.aiff',
        to: '/m/free.aiff',
        label: 'A - T',
        music: { removePid: 'OLD', label: 'A - T' },
      },
      { from: '/m/free.aiff', to: '/m/keep.aiff', label: 'A - T' },
    ])
  })

  // Closed Music that was not opened answers nothing. Sent with no ref, the copy reaches
  // main's own read of every Music location, which opens Music and keeps the file if any
  // entry points at it; marked unasked instead, a user with Music closed could never remove
  // a copy at all.
  it('leaves Music to main for every copy when the load could not ask it', async () => {
    api.appleMusicFileEntries.mockResolvedValue({ consulted: false, entries: {} })
    const s = source([row('/m/a.aiff', 'A'), row('/m/b.aiff', 'A')])
    await s.load()
    await s.removeCopies([r('/m/b.aiff', '/m/a.aiff')], hooks())
    expect(api.removeListDuplicates).toHaveBeenCalledWith([
      { from: '/m/b.aiff', to: '/m/a.aiff', label: 'A - T' },
    ])
  })

  it('says nothing about Music off macOS', async () => {
    const s = source([row('/m/a.aiff', 'A'), row('/m/b.aiff', 'A')], { mac: false })
    await s.load()
    await s.removeCopies([r('/m/b.aiff', '/m/a.aiff')], hooks())
    expect(api.removeListDuplicates).toHaveBeenCalledWith([
      { from: '/m/b.aiff', to: '/m/a.aiff', label: 'A - T' },
    ])
  })

  // The whole batch is one call in main, so its outcomes come back as they are, with no
  // Music-review result invented for them.
  it('hands back main outcomes as they are and steps once for the batch', async () => {
    const outcome = {
      from: '/m/b.aiff',
      fileTrashed: false,
      keptForLibrary: false,
      keptForMusic: true,
      music: 'held',
    }
    api.removeListDuplicates.mockResolvedValue([outcome])
    const s = source([row('/m/a.aiff', 'A'), row('/m/b.aiff', 'A')])
    await s.load()
    const h = hooks()
    const run = await s.removeCopies([r('/m/b.aiff', '/m/a.aiff')], h)
    expect(run).toEqual({
      removed: [],
      replaced: [outcome],
      librariesUntouched: false,
      replaceFailed: false,
    })
    expect(h.onStep).toHaveBeenCalledWith(1)
    expect(h.onDone).toHaveBeenCalledWith(1)
  })

  it('records a failed removal when main rejects', async () => {
    api.removeListDuplicates.mockRejectedValue(new Error('x'))
    const s = source([row('/m/a.aiff', 'A'), row('/m/b.aiff', 'A')])
    await s.load()
    const run = await s.removeCopies([r('/m/b.aiff', '/m/a.aiff')], hooks())
    expect(run).toMatchObject({ replaced: [], replaceFailed: true })
  })

  it('removes nothing once the run was stopped', async () => {
    const s = source([row('/m/a.aiff', 'A'), row('/m/b.aiff', 'A')])
    await s.load()
    await s.removeCopies([r('/m/b.aiff', '/m/a.aiff')], { ...hooks(), isCancelled: () => true })
    expect(api.removeListDuplicates).not.toHaveBeenCalled()
  })

  // Main reads every file Music holds before trashing, which takes most of a minute.
  it('passes on that main is checking Music, only while the removal runs', async () => {
    let phase: ((p: 'checking-music') => void) | undefined
    const off = vi.fn()
    api.onListRemovalPhase.mockImplementation((cb: (p: 'checking-music') => void) => {
      phase = cb
      return off
    })
    let finish: (v: unknown[]) => void = () => {}
    api.removeListDuplicates.mockReturnValue(new Promise((resolve) => (finish = resolve)))
    const s = source([row('/m/a.aiff', 'A'), row('/m/b.aiff', 'A')])
    await s.load()
    const h = hooks()
    const running = s.removeCopies([r('/m/b.aiff', '/m/a.aiff')], h)
    phase?.('checking-music')
    expect(h.onCheckingMusic).toHaveBeenCalledTimes(1)
    expect(off).not.toHaveBeenCalled()
    finish([])
    await running
    expect(off).toHaveBeenCalledTimes(1)
  })

  it('locates a copy at its own path and stops the writes in main', async () => {
    const s = source([row('/m/a.aiff', 'A')])
    expect(await s.locate('/m/a.aiff')).toBe('/m/a.aiff')
    s.cancel()
    expect(api.cancelListFixes).toHaveBeenCalledTimes(1)
  })

  // The list commits its patch a render later; the recount must already see the fix and
  // the trashed copies gone, and those rows must leave the list.
  it('reloads with what it wrote and without what it trashed, and drops those rows', async () => {
    const onRowsRemoved = vi.fn()
    const s = source([row('/m/a.aiff', 'Dj Lara'), row('/m/b.aiff', 'DJ Lara')], { onRowsRemoved })
    s.settle?.(
      [{ path: '/m/a.aiff', fields: { artist: { from: 'Dj Lara', to: 'DJ Lara' } } }],
      ['/m/b.aiff'],
    )
    expect(onRowsRemoved).toHaveBeenCalledWith(['/m/b.aiff'])
    expect((await s.load()).entries).toEqual([
      expect.objectContaining({ id: '/m/a.aiff', artist: 'DJ Lara' }),
    ])
  })

  // Music finds a file by its name, and after a fix the name Music shows is the new one.
  it('asks Music by the titles as they are after the fixes and without the trashed copies', async () => {
    const s = source([row('/m/a.aiff', 'A'), row('/m/b.aiff', 'A'), row('/m/c.aiff', 'a')])
    s.settle?.(
      [{ path: '/m/a.aiff', fields: { title: { from: 'Song', to: 'New' } } }],
      ['/m/b.aiff'],
    )
    await s.load()
    expect(api.appleMusicFileEntries).toHaveBeenCalledWith(
      [
        { path: '/m/a.aiff', title: 'New' },
        { path: '/m/c.aiff', title: 'Song' },
      ],
      false,
    )
  })

  // Each reload after Apply or Undo asked Music about every loaded file again: about 15 ms
  // a file on a NAS library, so seconds per reload on a list imported from Music.
  describe('Music answers kept for the open review', () => {
    const A1 = { persistentId: 'A1', label: 'A - Song' }
    it('asks again only for a file whose title changed', async () => {
      api.appleMusicFileEntries.mockResolvedValueOnce({
        consulted: true,
        entries: { '/m/a.aiff': [A1] },
      })
      let rows = [row('/m/a.aiff', 'A'), row('/m/b.aiff', 'A')]
      const s = source([], { rows: () => rows })
      await s.load()
      const renamed = { ...emptyMetadata(), title: 'New', artist: 'a' }
      rows = [
        rows[0],
        row('/m/b.aiff', 'a', { meta: renamed, diskSignature: trackSignature({ meta: renamed }) }),
      ]
      const load = await s.load()
      expect(api.appleMusicFileEntries).toHaveBeenLastCalledWith(
        [{ path: '/m/b.aiff', title: 'New' }],
        false,
      )
      expect(s.inMusic?.('/m/a.aiff')).toBe(true)
      expect(load.musicConsulted).toBe(true)
    })

    it('does not ask Music at all when nothing changed', async () => {
      api.appleMusicFileEntries.mockResolvedValueOnce({
        consulted: true,
        entries: { '/m/a.aiff': [A1] },
      })
      const s = source([row('/m/a.aiff', 'A'), row('/m/b.aiff', 'A')])
      await s.load()
      const load = await s.load()
      expect(api.appleMusicFileEntries).toHaveBeenCalledTimes(1)
      expect(load.musicConsulted).toBe(true)
      expect(s.inMusic?.('/m/a.aiff')).toBe(true)
      expect(s.inMusic?.('/m/b.aiff')).toBe(false)
    })

    // A write changes what Music holds too (its artist is in the label the removal checks).
    it('asks again for a file the review wrote', async () => {
      const s = source([row('/m/a.aiff', 'Dj Lara'), row('/m/b.aiff', 'DJ Lara')])
      await s.load()
      s.settle?.(
        [{ path: '/m/a.aiff', fields: { artist: { from: 'Dj Lara', to: 'DJ Lara' } } }],
        [],
      )
      await s.load()
      expect(api.appleMusicFileEntries).toHaveBeenLastCalledWith(
        [{ path: '/m/a.aiff', title: 'Song' }],
        false,
      )
    })

    // A removal can take an entry out of Music and leave the file in the list.
    it('asks again for the copies a removal touched', async () => {
      const s = source([row('/m/a.aiff', 'A'), row('/m/b.aiff', 'A')])
      await s.load()
      await s.removeCopies([r('/m/b.aiff', '/m/a.aiff')], hooks())
      await s.load()
      expect(api.appleMusicFileEntries).toHaveBeenCalledTimes(2)
      expect(api.appleMusicFileEntries).toHaveBeenLastCalledWith(
        [
          { path: '/m/a.aiff', title: 'Song' },
          { path: '/m/b.aiff', title: 'Song' },
        ],
        false,
      )
    })

    it('keeps no answer from a Music it could not ask', async () => {
      api.appleMusicFileEntries.mockResolvedValueOnce({ consulted: false, entries: {} })
      const s = source([row('/m/a.aiff', 'A'), row('/m/b.aiff', 'A')])
      await s.load()
      await s.load()
      expect(api.appleMusicFileEntries).toHaveBeenCalledTimes(2)
    })
  })

  // Music can take minutes on a library in a NAS, and nothing the review finds depends on it.
  it('shows what the files say without asking Music', () => {
    const s = source([row('/m/a.aiff', 'A'), row('/m/b.aiff', 'A', { loadingMeta: true })])
    const shown = s.preview?.()
    expect(shown?.entries.map((e) => e.id)).toEqual(['/m/a.aiff'])
    expect(shown?.skipped).toBe(1)
    expect(shown?.musicConsulted).toBeUndefined()
    expect(api.appleMusicFileEntries).not.toHaveBeenCalled()
  })

  it('takes its question to Music back when the review closes', () => {
    source([]).close?.()
    expect(api.cancelMusicFileEntries).toHaveBeenCalledTimes(1)
  })

  // Only a file in some group can be written or removed, so only those need Music. Asking
  // for every loaded file cost about 30 s on a 2000-track list imported from Music.
  it('asks Music only about the files the review groups', async () => {
    const word = (i: number) =>
      [...String(i)]
        .map((d) => 'abcdefghij'[Number(d)])
        .join('')
        .repeat(3)
    const titled = (path: string, artist: string, title: string) => {
      const meta = { ...emptyMetadata(), title, artist }
      return row(path, artist, { meta, diskSignature: trackSignature({ meta }) })
    }
    const grouped = [
      titled('/g/1.aiff', 'Dj Lara', 'Ta'),
      titled('/g/2.aiff', 'DJ Lara', 'Tb'),
      titled('/g/3.aiff', 'DJ Lara', 'Tc'),
      titled('/g/4.aiff', 'Ann', 'Song'),
      titled('/g/5.aiff', 'Ann', 'Song'),
      titled('/g/6.aiff', 'Ann', 'Song'),
    ]
    const rest = Array.from({ length: 994 }, (_, i) =>
      titled(`/r/${i}.aiff`, `x${word(i + 100)}`, `y${word(i + 100)}`),
    )
    await source([...rest.slice(0, 500), ...grouped, ...rest.slice(500)]).load()
    const [candidates] = api.appleMusicFileEntries.mock.calls[0]
    expect(candidates.map((c: { path: string }) => c.path).sort()).toEqual(
      grouped.map((r) => r.inputPath),
    )
  })

  // A stale answer would tell main a copy is free of Music when nobody asked this time.
  it('forgets the last Music answer when a reload fails', async () => {
    api.appleMusicFileEntries.mockResolvedValueOnce({
      consulted: true,
      entries: { '/m/b.aiff': [{ persistentId: 'B1', label: 'A - Song' }] },
    })
    const s = source([row('/m/a.aiff', 'A'), row('/m/b.aiff', 'A')])
    await s.load()
    expect(s.inMusic?.('/m/b.aiff')).toBe(true)
    s.settle?.([{ path: '/m/a.aiff', fields: { album: { from: '', to: 'B' } } }], [])
    api.appleMusicFileEntries.mockRejectedValueOnce(new Error('ipc'))
    await expect(s.load()).rejects.toThrow('ipc')
    expect(s.inMusic?.('/m/b.aiff')).toBe(false)
    await s.removeCopies([r('/m/b.aiff', '/m/a.aiff')], hooks())
    expect(api.removeListDuplicates).toHaveBeenCalledWith([
      { from: '/m/b.aiff', to: '/m/a.aiff', label: 'A - T' },
    ])
  })

  it('puts Music back on the entry the write went to, and nowhere when there was none', async () => {
    const s = source([])
    const f = { id: '/m/a.aiff', field: 'artist' as const, from: 'Dj Lara', to: 'DJ Lara' }
    const o = {
      id: '/m/a.aiff',
      fixes: [f],
      music: ['set' as const],
      file: 'written' as const,
      written: ['artist' as const],
    }
    await s.revertMusic({ ...o, musicId: 'PID' }, f)
    await s.revertMusic(o, f)
    expect(api.setMusicField).toHaveBeenCalledTimes(1)
    expect(api.setMusicField).toHaveBeenCalledWith('PID', 'artist', 'DJ Lara', 'Dj Lara')
  })

  it('puts Music back only while its entry still points at the file the write went to', async () => {
    const s = source([])
    const f = { id: '/m/a.aiff', field: 'artist' as const, from: 'Dj Lara', to: 'DJ Lara' }
    await s.revertMusic(
      {
        id: '/m/a.aiff',
        musicId: 'PID',
        path: '/m/a.aiff',
        fixes: [f],
        music: ['set'],
        file: 'written',
        written: ['artist'],
      },
      f,
    )
    expect(api.setMusicField).toHaveBeenCalledWith(
      'PID',
      'artist',
      'DJ Lara',
      'Dj Lara',
      '/m/a.aiff',
    )
  })

  describe('facts', () => {
    // A copy's analysis is read for every duplicate card on every render; over thousands
    // of rows each lookup must not walk the list again.
    it('reads a row by path without walking the list once per lookup', () => {
      const plain = Array.from({ length: 200 }, (_, i) => row(`/m/${i}.aiff`, 'A'))
      let reads = 0
      const rows = new Proxy(plain, {
        get(target, key, receiver) {
          if (typeof key === 'string' && /^\d+$/.test(key)) reads += 1
          return Reflect.get(target, key, receiver)
        },
      })
      const s = source(rows)
      for (let i = 0; i < 200; i++) expect(s.facts?.(`/m/${i}.aiff`)).toBe(plain[i])
      expect(reads).toBeLessThanOrEqual(plain.length)
    })

    // The list hands a new array whenever a row changes, such as an analysis landing.
    it('sees the rows of the latest snapshot', () => {
      let rows = [row('/m/a.aiff', 'A')]
      const s = source([], { rows: () => rows })
      expect(s.facts?.('/m/a.aiff')?.spectrum).toBeUndefined()
      const analyzed = row('/m/a.aiff', 'A', {
        spectrum: { cutoffHz: 20500, sampleRateHz: 44100, processed: false, hasKnee: true },
      } as Partial<TrackItem>)
      rows = [analyzed]
      expect(s.facts?.('/m/a.aiff')).toBe(analyzed)
    })
  })
})

// The damage scan reads the files the review reads: a row whose tags could not be read is
// left out here as it is from spellings and duplicates.
describe('listReviewSource damage', () => {
  it('scans the read rows only', async () => {
    const s = source([row('/m/a.mp3', 'A'), row('/m/b.mp3', 'A', { metaReadFailed: true })])
    await s.loadDamage?.()
    expect(api.scanDamage).toHaveBeenCalledWith(['/m/a.mp3'])
  })

  it('reviews the Serato rows of a list', async () => {
    const s = source([
      row('/m/a.aiff', 'A'),
      row('/m/s.aiff', 'A', { programs: ['serato'] }),
      row('/m/v.aiff', 'A', { programs: ['virtualdj'] }),
    ])
    const load = await s.load()
    expect(load.entries.map((e) => e.id)).toEqual(['/m/a.aiff', '/m/s.aiff', '/m/v.aiff'])
    await s.loadDamage?.()
    expect(api.scanDamage).toHaveBeenCalledWith(['/m/a.aiff', '/m/s.aiff', '/m/v.aiff'])
  })

  it('hands the staged repairs to main', async () => {
    const items = [
      { id: 'x', repair: { target: 'genre' as const, path: '/m/a.mp3', from: 'a', to: 'b' } },
    ]
    await source([row('/m/a.mp3', 'A')]).repairDamage?.(items)
    expect(api.repairDamage).toHaveBeenCalledWith(items)
  })

  it('asks to close Traktor or Engine DJ before repairing their damage, once, and then repairs', async () => {
    const calls: string[] = []
    askToApply.mockImplementation(async () => {
      calls.push('ask')
      return {}
    })
    api.repairDamage.mockImplementation(async () => {
      calls.push('repair')
      return []
    })
    const items = [
      { id: 'a', repair: { target: 'traktor', path: '/m/a.mp3', addMs: 5 } },
      { id: 'b', repair: { target: 'traktor', path: '/m/b.mp3', addMs: 5 } },
      { id: 'c', repair: { target: 'genre', path: '/m/c.mp3', from: 'a', to: 'b' } },
      { id: 'd', repair: { target: 'engine', path: '/m/d.mp3' } },
    ]
    await source([row('/m/a.mp3', 'A')]).repairDamage?.(items as never)
    expect(askToApply).toHaveBeenCalledOnce()
    expect(askToApply).toHaveBeenCalledWith(['traktor', 'engine'])
    expect(calls).toEqual(['ask', 'repair'])
  })

  it('leaves the asking to the review for a program its own tag sync reaches, so one Apply shows one prompt per program', async () => {
    const items = [
      { id: 'a', repair: { target: 'traktor', path: '/m/a.mp3', addMs: 5 } },
      { id: 'd', repair: { target: 'engine', path: '/m/d.mp3' } },
    ]
    await source([row('/m/a.mp3', 'A')]).repairDamage?.(items as never, ['traktor'])
    expect(askToApply).toHaveBeenCalledOnce()
    expect(askToApply).toHaveBeenCalledWith(['engine'])
    expect(api.repairDamage).toHaveBeenCalledWith(items)
  })

  it('does not ask when the repairs only touch tags', async () => {
    const items = [
      { id: 'x', repair: { target: 'genre' as const, path: '/m/a.mp3', from: 'a', to: 'b' } },
    ]
    await source([row('/m/a.mp3', 'A')]).repairDamage?.(items)
    expect(askToApply).not.toHaveBeenCalled()
  })
})

describe('listReviewSource incomplete', () => {
  const incomplete = { required: () => ['album'], suggest: () => undefined }

  it('hands the review the read files that lack a required field', async () => {
    const full = row('/m/b.aiff', 'B', {
      meta: { ...emptyMetadata(), title: 'Song', artist: 'B', album: 'LP' },
      diskSignature: trackSignature({
        meta: { ...emptyMetadata(), title: 'Song', artist: 'B', album: 'LP' },
      }),
    })
    const loaded = await source([row('/m/a.aiff', 'A'), full], { incomplete }).load()
    expect(loaded.incomplete).toEqual([{ id: '/m/a.aiff', fields: [{ field: 'album' }] }])
  })

  it('asks Music about an incomplete file, since the fill is written there too', async () => {
    await source([row('/m/a.aiff', 'A')], { incomplete }).load()
    expect(api.appleMusicFileEntries).toHaveBeenCalledWith(
      [{ path: '/m/a.aiff', title: 'Song' }],
      false,
    )
  })

  it('stops listing a field it filled once the reload comes, before the row catches up', async () => {
    const s = source([row('/m/a.aiff', 'A')], { incomplete })
    s.settle?.([{ path: '/m/a.aiff', fields: { album: { from: '', to: 'LP' } } }], [])
    expect((await s.load()).incomplete).toEqual([])
  })

  it('leaves the trashed copies out', async () => {
    const s = source([row('/m/a.aiff', 'A')], { incomplete })
    s.settle?.([], ['/m/a.aiff'])
    expect((await s.load()).incomplete).toEqual([])
  })

  it('looks for nothing when the opening has no required fields to check', async () => {
    expect((await source([row('/m/a.aiff', 'A')]).load()).incomplete).toBeUndefined()
  })
})
