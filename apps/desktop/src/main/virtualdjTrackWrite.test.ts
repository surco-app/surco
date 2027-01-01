import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { cueFingerprint } from './rekordboxCues'
import type { RekordboxMeta } from './rekordboxMetadata'
import { createRekordboxQueue } from './rekordboxQueue'
import type { CuesOp, EditOp, TagsOp, TrackOp } from './rekordboxQueueOps'
import { applyVirtualdjBatch } from './virtualdjBatch'
import { virtualdjCueRows } from './virtualdjCueSource'
import { parseVirtualdjDatabase } from './virtualdjDatabase'
import { virtualdjSongBlock, withVirtualdjSongs } from './virtualdjDatabaseWrite'
import { readVirtualdjLibrary, virtualdjLibraryRoots, virtualdjPlaylist } from './virtualdjLibrary'
import { createVirtualdjDraft } from './virtualdjLibraryWrite'
import { virtualdjEditFiles } from './virtualdjListsWrite'
import { applyVirtualdjTrack, virtualdjLibraryHas, virtualdjRootFor } from './virtualdjTrackWrite'

vi.mock('./virtualdjDatabase', async (importOriginal) => {
  const real = await importOriginal<typeof import('./virtualdjDatabase')>()
  return { ...real, parseVirtualdjDatabase: vi.fn(real.parseVirtualdjDatabase) }
})

const fixture = join(__dirname, 'virtualdjFixtures')
const FIXTURE_XML = readFileSync(join(fixture, 'database.xml'), 'utf8')
const CLOSE = '</VirtualDJ_Database>\r\n'
const HELD = '/Music/VirtualDJ Pruebas/Pray.mp3'

const META: RekordboxMeta = {
  title: 'Plastic & Dreams',
  artist: 'Jaydee',
  album: 'Plastic Dreams',
  albumArtist: '',
  genre: 'House',
  label: 'R&S',
  remixer: '',
  comment: 'a comment',
  year: '1992',
  trackNumber: '1',
  discNumber: '',
}

function library() {
  const base = mkdtempSync(join(tmpdir(), 'surco-vdj-track-write-'))
  const dir = join(base, 'VirtualDJ')
  cpSync(fixture, dir, { recursive: true })
  const volumes = join(base, 'Volumes')
  mkdirSync(volumes)
  const music = join(base, 'Music')
  mkdirSync(music)
  const backupDir = join(base, 'virtualdj-backups')
  let open = false
  const roots = () => virtualdjLibraryRoots(dir, volumes)
  const deps = {
    backupDir,
    roots,
    volumes,
    virtualdjOpen: vi.fn(async () => open),
    ensureClosed: vi.fn(async () => !open),
  }
  const track = (name: string, bytes = 'audio') => {
    const file = join(music, name)
    writeFileSync(file, bytes)
    return file
  }
  const drive = (name: string, xml: string) => {
    const volume = join(volumes, name)
    mkdirSync(join(volume, 'VirtualDJ'), { recursive: true })
    writeFileSync(join(volume, 'VirtualDJ', 'database.xml'), xml)
    return volume
  }
  const database = () => readFileSync(join(dir, 'database.xml'), 'utf8')
  const list = (id: string) =>
    virtualdjPlaylist(readVirtualdjLibrary(roots()), id).map((entry) => entry.path)
  const backups = (sub = '') => {
    const at = join(backupDir, sub)
    return existsSync(at) ? readdirSync(at).filter((n) => n !== 'lists') : []
  }
  return {
    dir,
    deps,
    volumes,
    track,
    drive,
    database,
    list,
    backups,
    roots,
    setOpen: (v: boolean) => {
      open = v
    },
  }
}

const added = (path: string, over: Partial<TrackOp> = {}): TrackOp => ({
  id: 'op1',
  kind: 'track',
  path,
  label: 'Plastic Dreams',
  facts: null,
  meta: META,
  wanted: [],
  known: [],
  stamps: {},
  add: true,
  ...over,
})

describe('applyVirtualdjBatch with a converted track', () => {
  it('adds it as a <Song> with its path, size and the four tags, and nothing VirtualDJ computes itself', async () => {
    const lib = library()
    const file = lib.track('Plastic Dreams.flac', 'flacdata')
    const result = await applyVirtualdjBatch([added(file)], lib.deps)
    expect(result).toMatchObject({
      ok: true,
      wrote: true,
      outcomes: [{ id: 'op1', applied: true }],
    })
    expect(lib.database()).toBe(
      `${FIXTURE_XML.slice(0, FIXTURE_XML.lastIndexOf(CLOSE))} <Song FilePath="${file}" FileSize="8" Flag="268435456">\r\n  <Tags Author="Jaydee" Title="Plastic &amp; Dreams" Genre="House" Album="Plastic Dreams" />\r\n </Song>\r\n${CLOSE}`,
    )
    expect(parseVirtualdjDatabase(lib.database()).at(-1)).toMatchObject({
      path: file,
      size: 8,
      title: 'Plastic & Dreams',
      artist: 'Jaydee',
      album: 'Plastic Dreams',
      genre: 'House',
    })
  })

  it('puts it in the lists picked for it, an existing one by its id and a new one by its name', async () => {
    const lib = library()
    const file = lib.track('Plastic Dreams.flac')
    const result = await applyVirtualdjBatch(
      [
        added(file, {
          wanted: [{ id: 'Carpeta/Dentro', name: 'Dentro' }, { name: 'Viernes' }],
        }),
      ],
      lib.deps,
    )
    expect(result).toMatchObject({ ok: true, outcomes: [{ id: 'op1', applied: true }] })
    expect(lib.list('Carpeta/Dentro')).toEqual(['/Music/Serato Pruebas/Pray.mp3', file])
    expect(lib.list('Viernes')).toEqual([file])
    expect(readFileSync(join(lib.dir, 'MyLists', 'order'), 'utf8')).toBe(
      'Carpeta\nSurco prueba\nSurco escrita\nViernes\n',
    )
  })

  it('takes it out of a list it was in that the pick leaves, and leaves a list it was never told about', async () => {
    const lib = library()
    const result = await applyVirtualdjBatch(
      [
        added('/Music/Serato Pruebas/Pray.mp3', {
          add: undefined,
          wanted: [],
          known: ['Surco prueba'],
        }),
      ],
      lib.deps,
    )
    expect(result).toMatchObject({
      ok: true,
      outcomes: [{ applied: true, notices: [{ code: 'playlist-changed', playlist: 'Dentro' }] }],
    })
    expect(lib.list('Surco prueba')).not.toContain('/Music/Serato Pruebas/Pray.mp3')
    expect(lib.list('Carpeta/Dentro')).toEqual(['/Music/Serato Pruebas/Pray.mp3'])
  })

  // A transfer adds thousands of tracks in one batch: reading the whole database again for
  // each one made 8.000 take a minute and a half.
  it('reads the database the same number of times for forty new tracks as for two', async () => {
    const parses = async (count: number): Promise<number> => {
      const lib = library()
      const ops = Array.from({ length: count }, (_, i) =>
        added(lib.track(`new ${i}.flac`), { id: `op${i}` }),
      )
      vi.mocked(parseVirtualdjDatabase).mockClear()
      await applyVirtualdjBatch(ops, lib.deps)
      return vi.mocked(parseVirtualdjDatabase).mock.calls.length
    }
    expect(await parses(40)).toBe(await parses(2))
  })

  it('lets the rest of the app run between groups of tracks, and still writes them all at once', async () => {
    const lib = library()
    const ops = Array.from({ length: 250 }, (_, i) =>
      added(lib.track(`new ${i}.flac`), { id: `op${i}` }),
    )
    const pause = vi.fn(async () => {})
    const result = await applyVirtualdjBatch(ops, { ...lib.deps, pause })
    expect(result.ok && result.outcomes.every((o) => o.applied)).toBe(true)
    expect(
      parseVirtualdjDatabase(lib.database()).filter((s) => /new \d+/.test(s.path)),
    ).toHaveLength(250)
    expect(pause).toHaveBeenCalledTimes(2)
  })

  it('adds a batch of new files exactly as it adds them one at a time, a file named twice only once', async () => {
    const lib = library()
    const files = [lib.track('x.flac'), lib.track('y.flac')]
    const ops = [...files, files[0]].map((file, i) => added(file, { id: `op${i}` }))
    const result = await applyVirtualdjBatch(ops, lib.deps)
    const song = (path: string) => ({ path, size: 5, ...META, genre: 'House' })
    const oneByOne = files.reduce(
      (xml, path) => withVirtualdjSongs(xml, [virtualdjSongBlock(song(path))]),
      FIXTURE_XML,
    )
    expect(lib.database()).toBe(oneByOne)
    expect(result.ok && result.outcomes.every((o) => o.applied)).toBe(true)
  })

  it('does not add a second <Song> for a file the database already has', async () => {
    const lib = library()
    const before = lib.database()
    const result = await applyVirtualdjBatch([added(HELD)], lib.deps)
    expect(result).toMatchObject({ ok: true, wrote: false, outcomes: [{ applied: true }] })
    expect(lib.database()).toBe(before)
  })

  it('writes a file on a drive into that drive database with its letter, leaving the home one as it was', async () => {
    const lib = library()
    const driveXml = `<?xml version="1.0" encoding="UTF-8"?>\r\n<VirtualDJ_Database Version="2026">\r\n <Song FilePath="E:/Otra/b.mp3" FileSize="3" Flag="268435456">\r\n </Song>\r\n${CLOSE}`
    const volume = lib.drive('Public', driveXml)
    mkdirSync(join(volume, 'Musica'))
    const file = join(volume, 'Musica', 'Plastic Dreams.flac')
    writeFileSync(file, 'abcd')
    const home = lib.database()
    await applyVirtualdjBatch([added(file)], lib.deps)
    expect(lib.database()).toBe(home)
    expect(readFileSync(join(volume, 'VirtualDJ', 'database.xml'), 'utf8')).toBe(
      `${driveXml.slice(0, driveXml.lastIndexOf(CLOSE))} <Song FilePath="E:/Musica/Plastic Dreams.flac" FileSize="4" Flag="268435456">\r\n  <Tags Author="Jaydee" Title="Plastic &amp; Dreams" Genre="House" Album="Plastic Dreams" />\r\n </Song>\r\n${CLOSE}`,
    )
  })

  // VirtualDJ keeps a drive's tracks in a database at the drive's root, made the first time it
  // meets one there, never in the home one: an external drive or a NAS share with no
  // VirtualDJ folder yet gets the database VirtualDJ would make (measured 11/11 on a NAS).
  it('makes the database a drive with no VirtualDJ folder needs, as VirtualDJ does, and adds the track there', async () => {
    const lib = library()
    const volume = join(lib.volumes, 'Public')
    mkdirSync(join(volume, 'Musica'), { recursive: true })
    const file = join(volume, 'Musica', 'Plastic Dreams.flac')
    writeFileSync(file, 'abcd')
    const home = lib.database()
    const result = await applyVirtualdjBatch([added(file)], lib.deps)
    expect(result).toMatchObject({ ok: true, outcomes: [{ applied: true, notices: [] }] })
    expect(lib.database()).toBe(home)
    expect(readFileSync(join(volume, 'VirtualDJ', 'database.xml'), 'utf8')).toBe(
      `<?xml version="1.0" encoding="UTF-8"?>\r\n<VirtualDJ_Database Version="2026">\r\n <Song FilePath="D:/Musica/Plastic Dreams.flac" FileSize="4" Flag="268435456">\r\n  <Tags Author="Jaydee" Title="Plastic &amp; Dreams" Genre="House" Album="Plastic Dreams" />\r\n </Song>\r\n${CLOSE}`,
    )
    expect(lib.roots().map((r) => r.root)).toContain(volume)
  })

  // VirtualDJ shows any database it finds on a drive: one left there for a track that never
  // went in is a library of nothing the DJ did not ask for.
  it('leaves a drive without a database when its track is not going in', () => {
    const lib = library()
    const volume = join(lib.volumes, 'USB')
    mkdirSync(volume)
    writeFileSync(join(volume, 'here.flac'), 'abc')
    for (const op of [
      added(join(volume, 'gone.flac')),
      added(join(volume, 'here.flac'), { meta: undefined }),
    ]) {
      const draft = createVirtualdjDraft()
      expect(applyVirtualdjTrack(draft, op, lib.roots(), lib.volumes).applied).toBe(false)
      expect(draft.changes()).toEqual([])
    }
  })

  it('makes one database for every new track of a batch on the same new drive', async () => {
    const lib = library()
    const volume = join(lib.volumes, 'USB')
    mkdirSync(volume)
    const files = ['a.flac', 'b.flac'].map((name) => {
      writeFileSync(join(volume, name), 'abc')
      return join(volume, name)
    })
    const result = await applyVirtualdjBatch(
      files.map((file, i) => added(file, { id: `op${i}` })),
      lib.deps,
    )
    expect(result.ok && result.outcomes.every((o) => o.applied)).toBe(true)
    expect(
      parseVirtualdjDatabase(readFileSync(join(volume, 'VirtualDJ', 'database.xml'), 'utf8')).map(
        (s) => s.path,
      ),
    ).toEqual(['D:/a.flac', 'D:/b.flac'])
  })

  // «Could not read» sent the DJ to a file that reads fine: the database already holds the
  // track under the drive's spelling, so there is nothing left to add.
  it('takes a track the drive database already holds under another spelling of the drive as there', () => {
    const lib = library()
    const volume = lib.drive(
      'USB',
      `<?xml version="1.0" encoding="UTF-8"?>\r\n<VirtualDJ_Database Version="2026">\r\n <Song FilePath="D:/a.flac" FileSize="3" Flag="268435456">\r\n </Song>\r\n${CLOSE}`,
    )
    writeFileSync(join(volume, 'a.flac'), 'abc')
    const draft = createVirtualdjDraft()
    const outcome = applyVirtualdjTrack(
      draft,
      added(join(lib.volumes, 'usb', 'a.flac')),
      lib.roots(),
      lib.volumes,
    )
    expect(outcome).toMatchObject({ applied: true, notices: [] })
    expect(draft.changes()).toEqual([])
  })

  // A database Surco cannot add to safely (no closing tag, or not in VirtualDJ's CRLF) is no
  // fault of the file: the DJ is told the write did not happen, not that the file is unreadable.
  it('says a track was not written when its database cannot take a song, not that it was unreadable', () => {
    const lib = library()
    const volume = lib.drive(
      'USB',
      '<?xml version="1.0" encoding="UTF-8"?>\n<VirtualDJ_Database Version="2026">\n',
    )
    writeFileSync(join(volume, 'a.flac'), 'abc')
    const outcome = applyVirtualdjTrack(
      createVirtualdjDraft(),
      added(join(volume, 'a.flac')),
      lib.roots(),
      lib.volumes,
    )
    expect(outcome).toMatchObject({
      applied: false,
      notices: [{ code: 'library-unwritable' }],
    })
  })

  // A disk macOS mounts read-only (NTFS, a locked card, a read-only share) failed the write of
  // the whole batch, the boot disk's tracks with it: only its own tracks are refused.
  it('refuses only the tracks on a drive Surco cannot write on, for that drive', async () => {
    const lib = library()
    const volume = join(lib.volumes, 'NTFS')
    mkdirSync(volume)
    writeFileSync(join(volume, 'a.flac'), 'abc')
    chmodSync(volume, 0o555)
    onTestFinished(() => chmodSync(volume, 0o755))
    const home = lib.track('Plastic Dreams.flac')
    const result = await applyVirtualdjBatch(
      [added(join(volume, 'a.flac'), { id: 'ntfs' }), added(home, { id: 'home' })],
      lib.deps,
    )
    expect(result).toMatchObject({
      ok: true,
      outcomes: [
        { id: 'ntfs', applied: false, notices: [{ code: 'disk-read-only' }] },
        { id: 'home', applied: true },
      ],
    })
    expect(parseVirtualdjDatabase(lib.database()).at(-1)?.path).toBe(home)
  })

  // A NAS that hangs at write time froze Surco on the main thread: the batch asks each disk
  // off it for a short while, refuses that disk's tracks for not answering, and writes the rest.
  it('refuses only the tracks on a disk that does not answer in time, and writes the others', async () => {
    const lib = library()
    const probe = {
      lstat: () => new Promise<never>(() => {}),
      readlink: async () => '/',
      access: () => new Promise<never>(() => {}),
      timeoutMs: 20,
    }
    const home = lib.track('Plastic Dreams.flac')
    const result = await applyVirtualdjBatch(
      [added(join(lib.volumes, 'Sleepy', 'a.flac'), { id: 'nas' }), added(home, { id: 'home' })],
      { ...lib.deps, probe },
    )
    expect(result).toMatchObject({
      ok: true,
      outcomes: [
        { id: 'nas', applied: false, notices: [{ code: 'disk-not-answering' }] },
        { id: 'home', applied: true },
      ],
    })
    expect(parseVirtualdjDatabase(lib.database()).at(-1)?.path).toBe(home)
  })

  // A conversion with playlists chosen sends a track that is not being added but goes into
  // playlists: its disk is asked off the main thread too.
  it('asks the disk of a track going only into playlists off the main thread too', async () => {
    const lib = library()
    const probe = {
      lstat: () => new Promise<never>(() => {}),
      readlink: async () => '/',
      access: () => new Promise<never>(() => {}),
      timeoutMs: 20,
    }
    const result = await applyVirtualdjBatch(
      [
        added(join(lib.volumes, 'Sleepy', 'a.flac'), {
          id: 'nas',
          add: undefined,
          wanted: [{ id: 'Viernes', name: 'Viernes' }],
        }),
      ],
      { ...lib.deps, probe },
    )
    expect(result).toMatchObject({
      ok: true,
      outcomes: [{ id: 'nas', applied: false, notices: [{ code: 'disk-not-answering' }] }],
    })
  })

  // A disk unplugged between the plan and the write is not one Surco cannot write on.
  it('tells a track on a drive no longer plugged in as not found', () => {
    const lib = library()
    const outcome = applyVirtualdjTrack(
      createVirtualdjDraft(),
      added(join(lib.volumes, 'Gone', 'a.flac')),
      lib.roots(),
      lib.volumes,
    )
    expect(outcome).toMatchObject({ applied: false, notices: [{ code: 'file-missing' }] })
  })

  // A database made for a write that did not land would leave a library of nothing behind.
  it('takes away the database it made when the write cannot land', async () => {
    const lib = library()
    const volume = join(lib.volumes, 'USB')
    mkdirSync(volume)
    const file = join(volume, 'a.flac')
    writeFileSync(file, 'abc')
    let calls = 0
    const result = await applyVirtualdjBatch([added(file)], {
      ...lib.deps,
      virtualdjOpen: vi.fn(async () => ++calls > 1),
    })
    expect(result).toMatchObject({ ok: false, reason: 'cancelled' })
    expect(readdirSync(volume)).toEqual(['a.flac'])
  })

  // On Windows VirtualDJ keeps a drive's tracks in a database at the drive's root that Surco
  // does not make yet: the refusal names the disk, not the file, which reads fine.
  it('refuses a track on a Windows drive with no database for its disk, not for its file', () => {
    const lib = library()
    const outcome = applyVirtualdjTrack(
      createVirtualdjDraft(),
      added('D:\\Music\\a.flac'),
      [{ dir: 'C:\\Users\\dj\\Documents\\VirtualDJ', root: '/' }],
      lib.volumes,
    )
    expect(outcome).toMatchObject({
      applied: false,
      notices: [{ code: 'disk-unknown', track: 'Plastic Dreams' }],
    })
  })

  // How VirtualDJ stores a network path is not measured: a track on a share named by its UNC
  // path is refused for that, never guessed into the home database.
  it('refuses a track on a network path for that', () => {
    const outcome = applyVirtualdjTrack(
      createVirtualdjDraft(),
      added('\\\\nas\\music\\a.flac'),
      [{ dir: 'C:\\Users\\dj\\Documents\\VirtualDJ', root: '/' }],
      library().volumes,
    )
    expect(outcome).toMatchObject({ applied: false, notices: [{ code: 'network-path' }] })
  })

  // No database where VirtualDJ keeps the boot disk's tracks: VirtualDJ has no library there
  // yet, and the file, which reads fine, is not the reason.
  it('refuses a track at home with no home database for its disk, not for its file', () => {
    const lib = library()
    const file = lib.track('Pray.flac')
    rmSync(join(lib.dir, 'database.xml'))
    const outcome = applyVirtualdjTrack(
      createVirtualdjDraft(),
      added(file),
      lib.roots(),
      lib.volumes,
    )
    expect(outcome).toMatchObject({ applied: false, notices: [{ code: 'disk-unknown' }] })
  })

  it('says a track whose file is gone was not found, not that it could not be read', async () => {
    const lib = library()
    const result = await applyVirtualdjBatch(
      [added(join(lib.dir, '..', 'Music', 'gone.flac'))],
      lib.deps,
    )
    expect(result).toMatchObject({
      ok: true,
      outcomes: [{ applied: false, notices: [{ code: 'file-missing', track: 'Plastic Dreams' }] }],
    })
  })

  // Two spellings of one database in the draft would both be renamed onto the same file, and
  // the last would silently drop what the first added.
  it('adds a track whose path spells the drive another way to the drive database as it is spelled', () => {
    const lib = library()
    const volume = lib.drive('Café', FIXTURE_XML)
    const draft = createVirtualdjDraft()
    const spelled = join(lib.volumes, 'cafe\u0301', 'a.flac')
    writeFileSync(join(volume, 'a.flac'), 'abc')
    const outcome = applyVirtualdjTrack(draft, added(spelled), lib.roots(), lib.volumes)
    expect(outcome.applied).toBe(true)
    const [change] = draft.changes()
    expect(change.file).toBe(join(volume, 'VirtualDJ', 'database.xml'))
    expect(parseVirtualdjDatabase(change.xml).at(-1)?.path).toBe('D:/a.flac')
  })

  // macOS lists the boot disk in /Volumes as a link to /: a database planned there would land
  // on the read-only system volume and fail the whole batch, and is not the DJ's home one.
  it("adds a track reached through the boot disk's link in /Volumes to the home database", () => {
    const lib = library()
    const file = lib.track('Plastic Dreams.flac')
    symlinkSync('/', join(lib.volumes, 'Macintosh HD'))
    const through = join(lib.volumes, 'Macintosh HD', file)
    const draft = createVirtualdjDraft()
    const outcome = applyVirtualdjTrack(draft, added(through), lib.roots(), lib.volumes)
    expect(outcome.applied).toBe(true)
    const [change] = draft.changes()
    expect(change.file).toBe(join(lib.dir, 'database.xml'))
    expect(parseVirtualdjDatabase(change.xml).at(-1)?.path).toBe(file)
  })

  it('adds a track on the boot disk to the home database, never to one of its own', async () => {
    const lib = library()
    const file = lib.track('Plastic Dreams.flac')
    await applyVirtualdjBatch([added(file)], lib.deps)
    expect(parseVirtualdjDatabase(lib.database()).at(-1)?.path).toBe(file)
    expect(readdirSync(lib.volumes)).toEqual([])
  })

  it('keeps a track whose source VirtualDJ still plays out of the database and of the picked lists', async () => {
    const lib = library()
    const file = lib.track('Pray.flac')
    const before = lib.database()
    const result = await applyVirtualdjBatch(
      [
        added(file, {
          from: HELD,
          add: undefined,
          wanted: [{ id: 'Surco escrita', name: 'Surco escrita' }],
        }),
      ],
      lib.deps,
    )
    expect(result).toMatchObject({
      ok: true,
      outcomes: [
        {
          applied: true,
          uncounted: true,
          notices: [{ code: 'source-in-virtualdj', playlist: 'Surco escrita' }],
        },
      ],
    })
    expect(lib.database()).toBe(before)
    expect(lib.list('Surco escrita')).not.toContain(file)
  })

  it('waits while VirtualDJ is open and writes once it closes, the database and the lists each into their own copies', async () => {
    const lib = library()
    const file = lib.track('Plastic Dreams.flac')
    const queue = createRekordboxQueue({
      store: { read: () => null, write: () => {}, setAside: () => {} },
      collection: () => lib.dir,
      applyBatch: (_c, ops, ensureClosed, stillQueued) =>
        applyVirtualdjBatch(ops, { ...lib.deps, ensureClosed, stillQueued }),
      repoint: async () => [],
      nodeStamps: async () => ({}),
      onChange: () => {},
      addsTracks: false,
    })
    queue.enqueue([added(file, { wanted: [{ id: 'Surco escrita', name: 'Surco escrita' }] })])
    lib.setOpen(true)
    expect(await queue.apply(async () => !(await lib.deps.virtualdjOpen()))).toEqual({
      status: 'refused',
      reason: 'cancelled',
    })
    expect(parseVirtualdjDatabase(lib.database()).map((s) => s.path)).not.toContain(file)
    lib.setOpen(false)
    expect(await queue.apply(async () => true)).toMatchObject({ status: 'applied', tracks: 1 })
    expect(parseVirtualdjDatabase(lib.database()).map((s) => s.path)).toContain(file)
    expect(lib.list('Surco escrita')).toContain(file)
    expect(lib.backups()).toHaveLength(1)
    expect(lib.backups('lists')).toHaveLength(1)
    expect(await queue.apply(async () => true)).toEqual({ status: 'empty' })
  })
})

describe('applyVirtualdjBatch retried after its lists could not be written', () => {
  it('takes the cues and tags it already wrote as done, with no conflict, and writes nothing twice', async () => {
    const lib = library()
    const song = parseVirtualdjDatabase(lib.database()).find((x) => x.path === HELD)
    const rows = virtualdjCueRows(song as NonNullable<typeof song>)
    const cues: CuesOp = {
      id: 'cues',
      kind: 'cues',
      contentId: `virtualdj:${HELD}`,
      path: HELD,
      label: 'Pray',
      wanted: rows.map((r, i) => ({
        id: r.id,
        ms: i === 0 ? 31000 : r.ms,
        kind: r.kind,
        color: r.color,
      })),
      fingerprint: cueFingerprint(rows),
    }
    const tags: TagsOp = {
      id: 'tags',
      kind: 'tags',
      path: HELD,
      label: 'Pray.mp3',
      fields: { tsng: 'Pray (edit)' },
      from: { tsng: 'Pray (W.I.P. In The Church Mix)' },
    }
    const create = { kind: 'create', parentId: 'root', name: 'Nueva', folder: false } as const
    const edit: EditOp = {
      id: 'edit',
      kind: 'edit',
      edit: create,
      stamps: {},
      files: virtualdjEditFiles(create, lib.roots()),
      label: 'Nueva',
    }
    const written = () => lib.database() !== FIXTURE_XML
    const blocked = { ...lib.deps, virtualdjOpen: vi.fn(async () => written()) }
    expect(await applyVirtualdjBatch([cues, tags, edit], blocked)).toEqual({
      ok: false,
      reason: 'cancelled',
      sound: ['database'],
    })
    const once = lib.database()
    expect(once).toContain('Title="Pray (edit)"')
    expect(once).toContain('Pos="31.0" Num="1"')
    expect(await applyVirtualdjBatch([cues, tags, edit], lib.deps)).toMatchObject({
      ok: true,
      outcomes: [
        { id: 'cues', applied: true, notices: [] },
        { id: 'tags', applied: true, notices: [] },
        { id: 'edit', applied: true },
      ],
    })
    expect(lib.database()).toBe(once)
    expect(lib.list('Nueva')).toEqual([])
  })
})

describe('virtualdjLibraryHas', () => {
  it('says a file is held when its database has it, or its source when the conversion came from one', () => {
    const lib = library()
    const has = virtualdjLibraryHas(lib.roots())
    expect(has(HELD)).toBe(true)
    expect(has('/Music/new.flac')).toBe(false)
    expect(has('/Music/new.flac', HELD)).toBe(true)
  })
})

describe('virtualdjRootFor', () => {
  it('gives a file on a drive with no VirtualDJ folder no database, since VirtualDJ never keeps a drive’s tracks in the home one', () => {
    const home = { dir: '/Users/dj/VirtualDJ', root: '/' }
    const drive = { dir: '/Volumes/Public/VirtualDJ', root: '/Volumes/Public' }
    expect(virtualdjRootFor('/Volumes/Public/a.flac', [home, drive])).toBe(drive)
    expect(virtualdjRootFor('/Users/dj/Music/a.flac', [home, drive])).toBe(home)
    expect(virtualdjRootFor('/Volumes/Nuevo/a.flac', [home, drive])).toBeNull()
  })

  it('on Windows gives a file to the database of its drive letter, and the home one only its own letter', () => {
    const home = { dir: 'C:\\Users\\dj\\Documents\\VirtualDJ', root: '/' }
    const drive = { dir: 'E:\\VirtualDJ', root: 'E:\\' }
    expect(virtualdjRootFor('E:\\Music\\a.flac', [home, drive])).toBe(drive)
    expect(virtualdjRootFor('e:/Music/a.flac', [home, drive])).toBe(drive)
    expect(virtualdjRootFor('C:\\Music\\a.flac', [home, drive])).toBe(home)
    expect(virtualdjRootFor('F:\\Music\\a.flac', [home, drive])).toBeNull()
  })
})
