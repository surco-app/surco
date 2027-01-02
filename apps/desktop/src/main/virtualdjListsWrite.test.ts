import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import log from 'electron-log/main'
import { describe, expect, it, vi } from 'vitest'
import type { PlaylistTrackRef, RekordboxPlaylistEdit } from '../shared/types'
import type { ContentFacts } from './rekordboxContentAdd'
import { createRekordboxQueue } from './rekordboxQueue'
import type { EditOp } from './rekordboxQueueOps'
import { applyVirtualdjBatch } from './virtualdjBatch'
import { readVirtualdjLibrary, virtualdjPlaylist } from './virtualdjLibrary'
import { readVirtualdjLists, virtualdjListRows } from './virtualdjLists'
import {
  applyVirtualdjListOps,
  dropVirtualdjListRows,
  virtualdjEditFiles,
} from './virtualdjListsWrite'

// Where these tests mount drives: nowhere a track lives, so no test makes a drive library.
const NO_VOLUMES = join(tmpdir(), 'surco-vdj-no-volumes')

const fixture = join(__dirname, 'virtualdjFixtures')
const LIST_HEAD = '<?xml version="1.0" encoding="UTF-8"?>\r\n<VirtualFolder noDuplicates="no">\r\n'
const FOLDER = readFileSync(join(fixture, 'MyLists', 'Carpeta.vdjfolder'))

function library() {
  const base = mkdtempSync(join(tmpdir(), 'surco-vdj-lists-write-'))
  const dir = join(base, 'VirtualDJ')
  cpSync(fixture, dir, { recursive: true })
  const lists = join(dir, 'MyLists')
  const backupDir = join(base, 'virtualdj-backups')
  const music = join(base, 'Music')
  mkdirSync(music)
  let open = false
  const roots = () => [{ dir, root: '/' }]
  const deps = {
    backupDir,
    roots,
    virtualdjOpen: vi.fn(async () => open),
    ensureClosed: vi.fn(async () => !open),
  }
  const track = (name: string, bytes = 'audio') => {
    const file = join(music, name)
    writeFileSync(file, bytes)
    return file
  }
  const op = (edit: RekordboxPlaylistEdit, id = 'op1'): EditOp => ({
    id,
    kind: 'edit',
    edit,
    stamps: {},
    files: virtualdjEditFiles(edit, roots()),
    label: 'L',
  })
  const run = (edit: RekordboxPlaylistEdit) => applyVirtualdjListOps([op(edit)], deps)
  const at = (rel: string) => join(lists, rel)
  const bytes = (rel: string) => readFileSync(at(rel))
  const text = (rel: string) => readFileSync(at(rel), 'utf8')
  const backups = () =>
    existsSync(join(backupDir, 'lists')) ? readdirSync(join(backupDir, 'lists')) : []
  const links = (id: string) =>
    virtualdjPlaylist(readVirtualdjLibrary(roots()), id).map((e) => e.linkId as string)
  return {
    dir,
    lists,
    deps,
    track,
    op,
    run,
    at,
    bytes,
    text,
    backups,
    links,
    roots,
    setOpen: (v: boolean) => {
      open = v
    },
  }
}

const original = (rel: string) => readFileSync(join(fixture, 'MyLists', rel))

describe('applyVirtualdjListOps', () => {
  // Only the steps of a library on hold need it, and every list edited would pay for it.
  it('adds no empty folder to the copy of a write that went in', async () => {
    const lib = library()
    mkdirSync(lib.at('Emptied'))
    await lib.run({ kind: 'create', parentId: 'root', name: 'Nueva', folder: false })
    const copy = join(lib.deps.backupDir, 'lists', lib.backups()[0], 'Local', 'MyLists')
    expect(existsSync(copy)).toBe(true)
    expect(existsSync(join(copy, 'Emptied'))).toBe(false)
  })

  it('creates an empty list as VirtualDJ writes one, CRLF, and puts it last in the LF order', async () => {
    const lib = library()
    const result = await lib.run({ kind: 'create', parentId: 'root', name: 'Nueva', folder: false })
    expect(result).toMatchObject({ ok: true, outcomes: [{ applied: true, createdId: 'Nueva' }] })
    expect(lib.text('Nueva.vdjfolder')).toBe(`${LIST_HEAD}</VirtualFolder>\r\n`)
    expect(lib.text('order')).toBe('Carpeta\nSurco prueba\nSurco escrita\nNueva\n')
    expect(readVirtualdjLists(lib.lists).map((n) => n.name)).toEqual([
      'Carpeta',
      'Surco prueba',
      'Surco escrita',
      'Nueva',
    ])
  })

  it('creates a list inside a folder with the pasted tracks, each with its path, size and idx', async () => {
    const lib = library()
    const a = lib.track('a & b.mp3', 'abc')
    const b = lib.track('b.flac', 'abcdef')
    const result = await lib.run({
      kind: 'create',
      parentId: 'Carpeta',
      name: 'Pegada',
      folder: false,
      tracks: [{ paths: [a] }, { paths: ['/old.wav', b] }],
    })
    expect(result).toMatchObject({
      ok: true,
      outcomes: [{ applied: true, createdId: 'Carpeta/Pegada', report: { added: 2 } }],
    })
    expect(lib.text('Carpeta.subfolders/Pegada.vdjfolder')).toBe(
      `${LIST_HEAD}\t<song path="${a.replace('&', '&amp;')}" size="3" idx="0" />\r\n\t<song path="${b}" size="6" idx="1" />\r\n</VirtualFolder>\r\n`,
    )
    expect(lib.text('Carpeta.subfolders/order')).toBe('Dentro\nPegada\n')
    expect(lib.bytes('order')).toEqual(original('order'))
  })

  it('creates a folder as its <VirtualFolder /> file plus a .subfolders directory with its own order', async () => {
    const lib = library()
    const result = await lib.run({ kind: 'create', parentId: 'root', name: 'Sets', folder: true })
    expect(result).toMatchObject({ ok: true, outcomes: [{ applied: true, createdId: 'Sets' }] })
    expect(lib.bytes('Sets.vdjfolder')).toEqual(FOLDER)
    expect(lib.text('Sets.subfolders/order')).toBe('')
    expect(readVirtualdjLists(lib.lists).at(-1)).toMatchObject({
      id: 'Sets',
      kind: 'folder',
      children: [],
    })
  })

  it('refuses a name a Mac file cannot carry or one a sibling already has, writing nothing', async () => {
    const lib = library()
    for (const name of ['a/b', 'a:b', ' ', 'surco PRUEBA']) {
      const result = await lib.run({ kind: 'create', parentId: 'root', name, folder: false })
      expect(result).toMatchObject({ ok: true, outcomes: [{ applied: false, reason: 'bad-name' }] })
    }
    expect(lib.bytes('order')).toEqual(original('order'))
    expect(lib.backups()).toEqual([])
  })

  it('refuses on Windows a name a Windows file cannot carry, so a backslash can never write a list outside MyLists', async () => {
    const lib = library()
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    try {
      for (const name of [
        '..\\x',
        'a*b',
        'a?b',
        'a"b',
        'a<b',
        'a>b',
        'a|b',
        'a\u0001b',
        'a/b',
        'a:b',
      ]) {
        const result = await lib.run({ kind: 'create', parentId: 'root', name, folder: false })
        expect(result, name).toMatchObject({
          ok: true,
          outcomes: [{ applied: false, reason: 'bad-name' }],
        })
      }
    } finally {
      if (platform) Object.defineProperty(process, 'platform', platform)
    }
    expect(lib.bytes('order')).toEqual(original('order'))
    expect(lib.backups()).toEqual([])
  })

  it('still accepts on a Mac the characters only Windows forbids, as it always did', async () => {
    const lib = library()
    const result = await lib.run({ kind: 'create', parentId: 'root', name: 'a*b?', folder: false })
    expect(result).toMatchObject({ ok: true, outcomes: [{ applied: true }] })
  })

  it('renames a list by renaming its file and its order line, keeping its bytes', async () => {
    const lib = library()
    await lib.run({ kind: 'rename', playlistId: 'Surco prueba', name: 'Renombrada' })
    expect(lib.bytes('Renombrada.vdjfolder')).toEqual(original('Surco prueba.vdjfolder'))
    expect(existsSync(lib.at('Surco prueba.vdjfolder'))).toBe(false)
    expect(lib.text('order')).toBe('Carpeta\nRenombrada\nSurco escrita\n')
  })

  it('renames only the case of a list without losing it on a case-insensitive disk', async () => {
    const lib = library()
    await lib.run({ kind: 'rename', playlistId: 'Surco prueba', name: 'Surco Prueba' })
    expect(readdirSync(lib.lists)).toContain('Surco Prueba.vdjfolder')
    expect(lib.bytes('Surco Prueba.vdjfolder')).toEqual(original('Surco prueba.vdjfolder'))
    expect(lib.text('order')).toBe('Carpeta\nSurco Prueba\nSurco escrita\n')
  })

  it('renames a folder, its .subfolders directory with the lists inside, and its order line', async () => {
    const lib = library()
    await lib.run({ kind: 'rename', playlistId: 'Carpeta', name: 'Cajón' })
    expect(lib.bytes('Cajón.vdjfolder')).toEqual(FOLDER)
    expect(lib.bytes('Cajón.subfolders/Dentro.vdjfolder')).toEqual(
      original('Carpeta.subfolders/Dentro.vdjfolder'),
    )
    expect(lib.bytes('Cajón.subfolders/order')).toEqual(original('Carpeta.subfolders/order'))
    expect(existsSync(lib.at('Carpeta.vdjfolder'))).toBe(false)
    expect(existsSync(lib.at('Carpeta.subfolders'))).toBe(false)
    expect(lib.text('order')).toBe('Cajón\nSurco prueba\nSurco escrita\n')
  })

  it('deletes a list and its order line', async () => {
    const lib = library()
    await lib.run({ kind: 'delete', playlistId: 'Surco escrita' })
    expect(existsSync(lib.at('Surco escrita.vdjfolder'))).toBe(false)
    expect(lib.text('order')).toBe('Carpeta\nSurco prueba\n')
  })

  it('deletes a folder with every list inside it', async () => {
    const lib = library()
    await lib.run({ kind: 'delete', playlistId: 'Carpeta' })
    expect(readdirSync(lib.lists).sort()).toEqual([
      'Surco escrita.vdjfolder',
      'Surco prueba.vdjfolder',
      'order',
    ])
    expect(lib.text('order')).toBe('Surco prueba\nSurco escrita\n')
  })

  it('deletes a folder even when a temp Surco left there after a crash sits inside it', async () => {
    const lib = library()
    writeFileSync(lib.at('Carpeta.subfolders/Dentro.vdjfolder.surco-write'), 'half')
    const result = await lib.run({ kind: 'delete', playlistId: 'Carpeta' })
    expect(result).toMatchObject({ ok: true, outcomes: [{ applied: true }] })
    expect(existsSync(lib.at('Carpeta.subfolders'))).toBe(false)
  })

  it('matches an order line written in another Unicode form, so deleting a list drops its line and adds none', async () => {
    const lib = library()
    const nfc = 'Caf\u00e9'
    const nfd = 'Cafe\u0301'
    writeFileSync(lib.at(`${nfc}.vdjfolder`), original('Surco escrita.vdjfolder'))
    writeFileSync(lib.at('order'), `Carpeta\n${nfd}\nSurco prueba\nSurco escrita\n`)
    await lib.run({ kind: 'delete', playlistId: nfc })
    expect(lib.text('order')).toBe('Carpeta\nSurco prueba\nSurco escrita\n')
  })

  it('does not list a name twice in order when its line is in another Unicode form', async () => {
    const lib = library()
    const nfc = 'Caf\u00e9'
    writeFileSync(lib.at(`${nfc}.vdjfolder`), original('Surco escrita.vdjfolder'))
    writeFileSync(lib.at('order'), 'Carpeta\nCafe\u0301\nSurco prueba\nSurco escrita\n')
    await lib.run({ kind: 'create', parentId: 'root', name: 'Nueva', folder: false })
    expect(lib.text('order')).toBe('Carpeta\nCafe\u0301\nSurco prueba\nSurco escrita\nNueva\n')
  })

  it('adds a track at the end with the next idx, keeps the rows already there and counts what it skipped', async () => {
    const lib = library()
    const c = lib.track('c.mp3', 'abcd')
    const result = await lib.run({
      kind: 'add',
      playlistId: 'Surco escrita',
      tracks: [
        { paths: ['/Music/VirtualDJ Pruebas/Pray.flac'] },
        { paths: [c] },
        { paths: ['/nowhere/gone.mp3'] },
      ],
    })
    expect(result).toMatchObject({
      ok: true,
      outcomes: [
        { applied: true, report: { added: 1, already: 1, notInCollection: 1, ambiguous: 0 } },
      ],
    })
    expect(lib.text('Surco escrita.vdjfolder')).toBe(
      original('Surco escrita.vdjfolder')
        .toString()
        .replace('</VirtualFolder>', `\t<song path="${c}" size="4" idx="1" />\r\n</VirtualFolder>`),
    )
  })

  it('adds tracks before the row named, and refuses one that is no longer there', async () => {
    const lib = library()
    const c = lib.track('c.mp3', 'abcd')
    const e = lib.track('e.mp3', 'ab')
    const [first] = lib.links('Surco escrita')
    const add = (path: string, beforeLinkId: string) =>
      lib.run({
        kind: 'add',
        playlistId: 'Surco escrita',
        tracks: [{ paths: [path] }],
        beforeLinkId,
      })
    await add(c, first)
    expect(lib.text('Surco escrita.vdjfolder')).toMatch(/c\.mp3" size="4" idx="0"[\s\S]*Pray\.flac/)
    expect(await add(e, first)).toMatchObject({
      outcomes: [{ applied: false, reason: 'stale' }],
    })
  })

  // Both were asked for over the list as it was read, with VirtualDJ open: the first one written
  // shifts the row the second one names.
  it('lands two queued adds where each was asked for', async () => {
    const lib = library()
    const [c, e] = [lib.track('c.mp3', 'abcd'), lib.track('e.mp3', 'ab')]
    const [first] = lib.links('Surco escrita')
    const add = (path: string) =>
      lib.op({
        kind: 'add',
        playlistId: 'Surco escrita',
        tracks: [{ paths: [path] }],
        beforeLinkId: first,
      })
    const result = await applyVirtualdjListOps([add(c), add(e)], lib.deps)
    expect(result).toMatchObject({ outcomes: [{ applied: true }, { applied: true }] })
    expect(lib.text('Surco escrita.vdjfolder')).toMatch(/c\.mp3[\s\S]*e\.mp3[\s\S]*Pray\.flac/)
  })

  // VirtualDJ writes its lists with noDuplicates="no": the same file may sit in two rows,
  // each with its own idx.
  it('adds a track the list already holds again when the gesture asks for repeats, since VirtualDJ itself lets a list hold a file twice', async () => {
    const lib = library()
    const c = lib.track('c.mp3', 'abcd')
    await lib.run({ kind: 'add', playlistId: 'Surco escrita', tracks: [{ paths: [c] }] })
    const result = await lib.run({
      kind: 'add',
      playlistId: 'Surco escrita',
      tracks: [{ paths: [c] }],
      repeats: true,
    })
    expect(result).toMatchObject({
      ok: true,
      outcomes: [
        { applied: true, report: { added: 1, already: 0, notInCollection: 0, ambiguous: 0 } },
      ],
    })
    expect(lib.text('Surco escrita.vdjfolder')).toBe(
      original('Surco escrita.vdjfolder')
        .toString()
        .replace(
          '</VirtualFolder>',
          `\t<song path="${c}" size="4" idx="1" />\r\n\t<song path="${c}" size="4" idx="2" />\r\n</VirtualFolder>`,
        ),
    )
    expect(new Set(lib.links('Surco escrita')).size).toBe(3)
  })

  // A write that left the state unknown stops the queue with the operation still in it, and
  // some of its files may be written: what the list held when the gesture was made is what
  // tells the second run that the row is already there.
  it('adds the row once when the same queued add that asks for repeats is applied again', async () => {
    const lib = library()
    const c = lib.track('c.mp3', 'abcd')
    await lib.run({ kind: 'add', playlistId: 'Surco escrita', tracks: [{ paths: [c] }] })
    const again = lib.op({
      kind: 'add',
      playlistId: 'Surco escrita',
      tracks: [{ paths: [c] }],
      repeats: true,
    })
    expect(await applyVirtualdjListOps([again], lib.deps)).toMatchObject({ ok: true, wrote: true })
    expect(await applyVirtualdjListOps([again], lib.deps)).toMatchObject({
      ok: true,
      wrote: false,
      outcomes: [{ applied: false, reason: 'stale' }],
    })
    expect(lib.links('Surco escrita')).toHaveLength(3)
  })

  it('adds a track named twice in one gesture as two rows, in order, when the gesture asks for repeats', async () => {
    const lib = library()
    const c = lib.track('c.mp3', 'abcd')
    const e = lib.track('e.mp3', 'ab')
    const result = await lib.run({
      kind: 'add',
      playlistId: 'Surco escrita',
      tracks: [{ paths: [c] }, { paths: [e] }, { paths: [c] }, { paths: ['/nowhere/gone.mp3'] }],
      repeats: true,
    })
    expect(result).toMatchObject({
      ok: true,
      outcomes: [
        { applied: true, report: { added: 3, already: 0, notInCollection: 1, ambiguous: 0 } },
      ],
    })
    expect(virtualdjListRows(lib.text('Surco escrita.vdjfolder')).map((r) => r.path)).toEqual([
      '/Music/VirtualDJ Pruebas/Pray.flac',
      c,
      e,
      c,
    ])
  })

  it('creates a list holding a track as often as the gesture named it when it asks for repeats', async () => {
    const lib = library()
    const a = lib.track('a.mp3', 'abc')
    const b = lib.track('b.flac', 'abcdef')
    const result = await lib.run({
      kind: 'create',
      parentId: 'root',
      name: 'Repetida',
      folder: false,
      tracks: [{ paths: [a] }, { paths: [b] }, { paths: [a] }],
      repeats: true,
    })
    expect(result).toMatchObject({
      ok: true,
      outcomes: [
        {
          applied: true,
          createdId: 'Repetida',
          report: { added: 3, already: 0, notInCollection: 0, ambiguous: 0 },
        },
      ],
    })
    expect(lib.text('Repetida.vdjfolder')).toBe(
      `${LIST_HEAD}\t<song path="${a}" size="3" idx="0" />\r\n\t<song path="${b}" size="6" idx="1" />\r\n\t<song path="${a}" size="3" idx="2" />\r\n</VirtualFolder>\r\n`,
    )
  })

  it('matches the rows of a Windows list whatever separator or letter case Surco names them with, and keeps the spelling of the rows it leaves', async () => {
    const lib = library()
    const rows = ['C:/Music/a.mp3', 'C:/Music/b.mp3']
    const list = `${LIST_HEAD}${rows.map((p, i) => `\t<song path="${p}" size="1" idx="${i}" />\r\n`).join('')}</VirtualFolder>\r\n`
    writeFileSync(lib.at('Surco escrita.vdjfolder'), list)
    expect(
      await lib.run({
        kind: 'add',
        playlistId: 'Surco escrita',
        tracks: [{ paths: ['c:\\Music\\a.mp3'] }],
      }),
    ).toMatchObject({ ok: true, outcomes: [{ applied: false, report: { already: 1 } }] })
    const [, b] = lib.links('Surco escrita')
    expect(
      await lib.run({ kind: 'remove', playlistId: 'Surco escrita', linkIds: [b] }),
    ).toMatchObject({ ok: true, outcomes: [{ applied: true }] })
    expect(lib.text('Surco escrita.vdjfolder')).toBe(
      `${LIST_HEAD}\t<song path="C:/Music/a.mp3" size="1" idx="0" />\r\n</VirtualFolder>\r\n`,
    )
  })

  it('refuses as unreadable a list holding a byte that is not UTF-8, so its other rows never get a replacement character', async () => {
    const lib = library()
    const c = lib.track('c.mp3', 'abcd')
    const bad = Buffer.concat([
      original('Surco escrita.vdjfolder').subarray(0, -'</VirtualFolder>\r\n'.length),
      Buffer.from('\t<song path="/Music/Caf', 'utf8'),
      Buffer.from([0xe9]),
      Buffer.from('.mp3" size="1" idx="1" />\r\n</VirtualFolder>\r\n', 'utf8'),
    ])
    writeFileSync(lib.at('Surco escrita.vdjfolder'), bad)
    expect(
      await lib.run({ kind: 'add', playlistId: 'Surco escrita', tracks: [{ paths: [c] }] }),
    ).toEqual({ ok: false, reason: 'unreadable' })
    expect(lib.bytes('Surco escrita.vdjfolder')).toEqual(bad)
    expect(lib.backups()).toEqual([])
  })

  it('removes a row and numbers the rest again, keeping every other attribute', async () => {
    const lib = library()
    const [, flac] = lib.links('Surco prueba')
    await lib.run({ kind: 'remove', playlistId: 'Surco prueba', linkIds: [flac] })
    const lines = original('Surco prueba.vdjfolder').toString().split('\r\n')
    expect(lib.text('Surco prueba.vdjfolder')).toBe(
      [
        lines[0],
        lines[1],
        lines[2],
        lines[4].replace('idx="2"', 'idx="1"'),
        lines[5].replace('idx="3"', 'idx="2"'),
        lines[6].replace('idx="4"', 'idx="3"'),
        lines[7],
        '',
      ].join('\r\n'),
    )
  })

  it('reorders rows by rewriting idx, so VirtualDJ plays them in the new order', async () => {
    const lib = library()
    const links = lib.links('Surco prueba')
    await lib.run({
      kind: 'move',
      playlistId: 'Surco prueba',
      linkIds: [links[4]],
      beforeLinkId: links[0],
    })
    expect(
      virtualdjPlaylist(readVirtualdjLibrary(lib.roots()), 'Surco prueba').map((e) => e.path),
    ).toEqual([
      '/Music/VirtualDJ Pruebas/Pray.wav',
      '/Music/Serato Pruebas/Pray.mp3',
      '/Music/Serato Pruebas/Pray.flac',
      '/Music/VirtualDJ Pruebas/Pray.aiff',
      '/Music/VirtualDJ Pruebas/Pray.m4a',
    ])
    const written = lib.text('Surco prueba.vdjfolder')
    expect(written.split('\r\n')).toHaveLength(9)
    expect(written.replace(/\r\n/g, '')).not.toContain('\n')
    expect([...written.matchAll(/idx="(\d+)"/g)].map((m) => m[1])).toEqual([
      '0',
      '1',
      '2',
      '3',
      '4',
    ])
  })

  describe('reorder', () => {
    const paths = (lib: ReturnType<typeof library>, id: string) =>
      virtualdjPlaylist(readVirtualdjLibrary(lib.roots()), id).map((e) => e.path)

    it('puts the rows named first in the given order and keeps every other row after, in its order', async () => {
      const lib = library()
      const links = lib.links('Surco prueba')
      const before = paths(lib, 'Surco prueba')
      const result = await lib.run({
        kind: 'reorder',
        playlistId: 'Surco prueba',
        linkIds: [links[3], links[1]],
      })
      expect(result).toMatchObject({ ok: true, wrote: true, outcomes: [{ applied: true }] })
      expect(paths(lib, 'Surco prueba')).toEqual([
        before[3],
        before[1],
        before[0],
        before[2],
        before[4],
      ])
      expect(
        [...lib.text('Surco prueba.vdjfolder').matchAll(/idx="(\d+)"/g)].map((m) => m[1]),
      ).toEqual(['0', '1', '2', '3', '4'])
    })

    it('keeps both links of a file the list holds twice', async () => {
      const lib = library()
      const rows = ['/Music/a.mp3', '/Music/b.mp3', '/Music/a.mp3']
      writeFileSync(
        lib.at('Surco escrita.vdjfolder'),
        `${LIST_HEAD}${rows.map((p, i) => `\t<song path="${p}" size="1" idx="${i}" />\r\n`).join('')}</VirtualFolder>\r\n`,
      )
      const [a0, b, a2] = lib.links('Surco escrita')
      await lib.run({ kind: 'reorder', playlistId: 'Surco escrita', linkIds: [b, a2] })
      expect(paths(lib, 'Surco escrita')).toEqual(['/Music/b.mp3', '/Music/a.mp3', '/Music/a.mp3'])
      expect(a0).not.toBe(a2)
    })

    it('refuses a row the list does not have or one named twice, and writes nothing', async () => {
      const lib = library()
      const links = lib.links('Surco prueba')
      const before = lib.bytes('Surco prueba.vdjfolder')
      for (const linkIds of [[`${links[0]}x`], [links[0], links[0]]]) {
        expect(
          await lib.run({ kind: 'reorder', playlistId: 'Surco prueba', linkIds }),
        ).toMatchObject({
          ok: true,
          outcomes: [{ applied: false, reason: 'stale' }],
        })
      }
      expect(lib.bytes('Surco prueba.vdjfolder')).toEqual(before)
      expect(lib.backups()).toEqual([])
    })

    it('writes and backs up nothing when the order is the stored one', async () => {
      const lib = library()
      const links = lib.links('Surco prueba')
      const result = await lib.run({
        kind: 'reorder',
        playlistId: 'Surco prueba',
        linkIds: [links[0], links[1]],
      })
      expect(result).toMatchObject({ ok: true, wrote: false, outcomes: [{ applied: true }] })
      expect(lib.backups()).toEqual([])
    })
  })

  it('refuses a queued folder delete when a list was added inside it in VirtualDJ meanwhile, so that list is not wiped', async () => {
    const lib = library()
    const op = lib.op({ kind: 'delete', playlistId: 'Carpeta' })
    writeFileSync(lib.at('Carpeta.subfolders/Nueva.vdjfolder'), `${LIST_HEAD}</VirtualFolder>\r\n`)
    const result = await applyVirtualdjListOps([op], lib.deps)
    expect(result).toMatchObject({
      ok: true,
      outcomes: [{ applied: false, reason: 'stale', notices: [{ code: 'edit-changed' }] }],
    })
    expect(existsSync(lib.at('Carpeta.subfolders/Nueva.vdjfolder'))).toBe(true)
    expect(lib.bytes('Carpeta.vdjfolder')).toEqual(FOLDER)
  })

  it('refuses a queued folder rename when a list inside it gained tracks in VirtualDJ meanwhile', async () => {
    const lib = library()
    const op = lib.op({ kind: 'rename', playlistId: 'Carpeta', name: 'Otra' })
    const grown = original('Carpeta.subfolders/Dentro.vdjfolder')
      .toString()
      .replace(
        '</VirtualFolder>',
        '\t<song path="/Music/otra.mp3" size="1" idx="1" />\r\n</VirtualFolder>',
      )
    writeFileSync(lib.at('Carpeta.subfolders/Dentro.vdjfolder'), grown)
    const result = await applyVirtualdjListOps([op], lib.deps)
    expect(result).toMatchObject({ ok: true, outcomes: [{ applied: false, reason: 'stale' }] })
    expect(lib.text('Carpeta.subfolders/Dentro.vdjfolder')).toBe(grown)
    expect(existsSync(lib.at('Otra.vdjfolder'))).toBe(false)
  })

  it('refuses a queued list delete or move when the list gained tracks in VirtualDJ meanwhile', async () => {
    const lib = library()
    const ops = [
      lib.op({ kind: 'delete', playlistId: 'Surco escrita' }, 'del'),
      lib.op(
        { kind: 'moveNode', playlistId: 'Surco escrita', parentId: 'Carpeta', beforeId: null },
        'mv',
      ),
    ]
    const grown = original('Surco escrita.vdjfolder')
      .toString()
      .replace(
        '</VirtualFolder>',
        '\t<song path="/Music/otra.mp3" size="1" idx="1" />\r\n</VirtualFolder>',
      )
    writeFileSync(lib.at('Surco escrita.vdjfolder'), grown)
    const result = await applyVirtualdjListOps(ops, lib.deps)
    expect(result).toMatchObject({
      ok: true,
      outcomes: [
        { applied: false, reason: 'stale' },
        { applied: false, reason: 'stale' },
      ],
    })
    expect(lib.text('Surco escrita.vdjfolder')).toBe(grown)
  })

  it('refuses a queued create when VirtualDJ made a list of that name meanwhile', async () => {
    const lib = library()
    const op = lib.op({ kind: 'create', parentId: 'root', name: 'Nueva', folder: false })
    writeFileSync(lib.at('Nueva.vdjfolder'), original('Surco escrita.vdjfolder'))
    const result = await applyVirtualdjListOps([op], lib.deps)
    expect(result).toMatchObject({ ok: true, outcomes: [{ applied: false, reason: 'stale' }] })
    expect(lib.bytes('Nueva.vdjfolder')).toEqual(original('Surco escrita.vdjfolder'))
  })

  it('refuses a row edit on a list that changed in VirtualDJ since it was read, even when the rows it names are still in place', async () => {
    const lib = library()
    const links = lib.links('Surco escrita')
    const op = lib.op({ kind: 'remove', playlistId: 'Surco escrita', linkIds: [links[0]] })
    const added = original('Surco escrita.vdjfolder')
      .toString()
      .replace(
        '</VirtualFolder>',
        '\t<song path="/Music/otra.mp3" size="1" idx="1" />\r\n</VirtualFolder>',
      )
    writeFileSync(lib.at('Surco escrita.vdjfolder'), added)
    const result = await applyVirtualdjListOps([op], lib.deps)
    expect(result).toMatchObject({
      ok: true,
      outcomes: [{ applied: false, reason: 'stale', notices: [{ code: 'edit-changed' }] }],
    })
    expect(lib.text('Surco escrita.vdjfolder')).toBe(added)
  })

  it('refuses to rewrite a list holding anything between its rows that Surco does not know, so nothing in it is lost', async () => {
    const lib = library()
    const odd = `${LIST_HEAD}\t<song path="/a.mp3" idx="0" />\r\n\t<song idx="1" />\r\n\t<song path="/b.mp3" idx="2" />\r\n</VirtualFolder>\r\n`
    writeFileSync(lib.at('Surco escrita.vdjfolder'), odd)
    const [first] = lib.links('Surco escrita')
    const result = await lib.run({ kind: 'remove', playlistId: 'Surco escrita', linkIds: [first] })
    expect(result).toMatchObject({ ok: true, outcomes: [{ applied: false, reason: 'unreadable' }] })
    expect(lib.text('Surco escrita.vdjfolder')).toBe(odd)
  })

  it('moves a list into a folder before a sibling, in both order files', async () => {
    const lib = library()
    await lib.run({
      kind: 'moveNode',
      playlistId: 'Surco escrita',
      parentId: 'Carpeta',
      beforeId: 'Carpeta/Dentro',
    })
    expect(lib.bytes('Carpeta.subfolders/Surco escrita.vdjfolder')).toEqual(
      original('Surco escrita.vdjfolder'),
    )
    expect(existsSync(lib.at('Surco escrita.vdjfolder'))).toBe(false)
    expect(lib.text('Carpeta.subfolders/order')).toBe('Surco escrita\nDentro\n')
    expect(lib.text('order')).toBe('Carpeta\nSurco prueba\n')
  })

  it('reorders lists in the same folder by their order lines alone', async () => {
    const lib = library()
    await lib.run({
      kind: 'moveNode',
      playlistId: 'Surco escrita',
      parentId: 'root',
      beforeId: 'Carpeta',
    })
    expect(lib.text('order')).toBe('Surco escrita\nCarpeta\nSurco prueba\n')
    expect(lib.bytes('Surco escrita.vdjfolder')).toEqual(original('Surco escrita.vdjfolder'))
  })

  it('sorts the lists of a folder by their order lines alone, skipping one that has gone', async () => {
    const lib = library()
    await lib.run({
      kind: 'sortNodes',
      parentId: 'root',
      ids: ['Surco prueba', 'Ya no esta', 'Surco escrita', 'Carpeta'],
    })
    expect(lib.text('order')).toBe('Surco prueba\nSurco escrita\nCarpeta\n')
    expect(lib.bytes('Surco escrita.vdjfolder')).toEqual(original('Surco escrita.vdjfolder'))
  })

  it('leaves every list it did not change byte for byte as VirtualDJ wrote it', async () => {
    const lib = library()
    await lib.run({
      kind: 'add',
      playlistId: 'Surco escrita',
      tracks: [{ paths: [lib.track('x.mp3')] }],
    })
    for (const rel of [
      'Surco prueba.vdjfolder',
      'Carpeta.vdjfolder',
      'Carpeta.subfolders/Dentro.vdjfolder',
      'Carpeta.subfolders/order',
      'order',
    ])
      expect(lib.bytes(rel)).toEqual(original(rel))
  })

  it('copies MyLists to the VirtualDJ backups before it writes', async () => {
    const lib = library()
    await lib.run({ kind: 'delete', playlistId: 'Carpeta' })
    const [folder] = lib.backups()
    const copy = join(lib.deps.backupDir, 'lists', folder, 'Local', 'MyLists')
    expect(readFileSync(join(copy, 'Carpeta.subfolders', 'Dentro.vdjfolder'))).toEqual(
      original('Carpeta.subfolders/Dentro.vdjfolder'),
    )
    expect(readFileSync(join(copy, 'order'))).toEqual(original('order'))
  })

  // A copy of an empty MyLists holds nothing to restore and would push a real one out of the last 20.
  it('takes no copy when MyLists held no file before the edit', async () => {
    const lib = library()
    rmSync(lib.lists, { recursive: true })
    mkdirSync(lib.lists)
    const result = await lib.run({ kind: 'create', parentId: 'root', name: 'Nueva', folder: false })
    expect(result).toMatchObject({ ok: true })
    expect(lib.text('Nueva.vdjfolder')).toBe(`${LIST_HEAD}</VirtualFolder>\r\n`)
    expect(lib.backups()).toEqual([])
  })

  it('keeps the MyLists copies in their own 20, so a run of list edits never pushes out the database copies', async () => {
    const lib = library()
    const database = join(lib.deps.backupDir, '2026-01-01T00-00-00-000Z')
    mkdirSync(join(database, 'Local'), { recursive: true })
    writeFileSync(join(database, 'Local', 'database.xml'), 'copy')
    for (let i = 0; i < 22; i++)
      await lib.run({
        kind: 'moveNode',
        playlistId: 'Surco escrita',
        parentId: 'root',
        beforeId: i % 2 === 0 ? 'Carpeta' : null,
      })
    expect(readFileSync(join(database, 'Local', 'database.xml'), 'utf8')).toBe('copy')
    expect(lib.backups()).toHaveLength(20)
  })

  it('puts every file and folder back when VirtualDJ opens partway through a folder rename', async () => {
    const lib = library()
    const open = lib.deps.virtualdjOpen
    for (let i = 0; i < 6; i++) open.mockResolvedValueOnce(false)
    open.mockResolvedValue(true)
    const result = await lib.run({ kind: 'rename', playlistId: 'Carpeta', name: 'Otra' })
    expect(result).toEqual({ ok: false, reason: 'cancelled' })
    expect(open).toHaveBeenCalledTimes(7)
    const tree = (root: string) =>
      (readdirSync(root, { recursive: true }) as string[]).sort().map((rel) => {
        const path = join(root, rel)
        return [rel, statSync(path).isDirectory() ? 'dir' : readFileSync(path)]
      })
    expect(tree(lib.lists)).toEqual(tree(join(fixture, 'MyLists')))
  })

  it('writes nothing when VirtualDJ opens after the backup, right before the rename', async () => {
    const lib = library()
    lib.deps.virtualdjOpen.mockResolvedValueOnce(false).mockResolvedValue(true)
    const result = await lib.run({ kind: 'rename', playlistId: 'Carpeta', name: 'Otra' })
    expect(result).toEqual({ ok: false, reason: 'cancelled' })
    expect(readdirSync(lib.lists).sort()).toEqual(readdirSync(join(fixture, 'MyLists')).sort())
    expect(lib.bytes('order')).toEqual(original('order'))
    expect(lib.bytes('Carpeta.subfolders/Dentro.vdjfolder')).toEqual(
      original('Carpeta.subfolders/Dentro.vdjfolder'),
    )
  })
})

describe('the VirtualDJ list queue', () => {
  function queued() {
    const lib = library()
    const queue = createRekordboxQueue({
      store: { read: () => null, write: () => {}, setAside: () => {} },
      collection: () => lib.dir,
      applyBatch: (_c, ops, ensureClosed, stillQueued) =>
        applyVirtualdjBatch(ops, { ...lib.deps, volumes: NO_VOLUMES, ensureClosed, stillQueued }),
      repoint: async () => [],
      nodeStamps: async () => ({}),
      onChange: () => {},
      addsTracks: false,
    })
    return { ...lib, queue }
  }

  it('waits while VirtualDJ is open and writes the list once it closes', async () => {
    const lib = queued()
    lib.setOpen(true)
    lib.queue.enqueue([lib.op({ kind: 'create', parentId: 'root', name: 'Luego', folder: false })])
    expect(await lib.queue.apply(async () => false)).toEqual({
      status: 'refused',
      reason: 'cancelled',
    })
    expect(existsSync(lib.at('Luego.vdjfolder'))).toBe(false)
    expect(lib.queue.isEmpty()).toBe(false)
    lib.setOpen(false)
    expect(await lib.queue.apply(async () => true)).toMatchObject({ status: 'applied' })
    expect(existsSync(lib.at('Luego.vdjfolder'))).toBe(true)
    expect(lib.queue.isEmpty()).toBe(true)
    expect(lib.backups()).toHaveLength(1)
  })
})

describe('dropVirtualdjListRows', () => {
  const WAV = '/Music/VirtualDJ Pruebas/Pray.wav'

  it('drops the rows of the files in every list and leaves the other rows and lists byte for byte', async () => {
    const lib = library()
    expect(await dropVirtualdjListRows([WAV], lib.deps)).toBe('written')
    expect(lib.text('Surco prueba.vdjfolder')).toBe(
      original('Surco prueba.vdjfolder')
        .toString()
        .replace(/\t<song path="[^"]*Pray\.wav"[^\n]*\n/, ''),
    )
    expect(lib.text('Carpeta.vdjfolder')).toBe(FOLDER.toString())
    expect(lib.bytes('Surco escrita.vdjfolder')).toEqual(original('Surco escrita.vdjfolder'))
  })

  it('writes nothing for a file no list holds', async () => {
    const lib = library()
    expect(await dropVirtualdjListRows(['/Music/Other.mp3'], lib.deps)).toBe('nothing')
  })

  it('cancels while VirtualDJ is open, leaving the lists as they are', async () => {
    const lib = library()
    lib.setOpen(true)
    expect(await dropVirtualdjListRows([WAV], lib.deps)).toBe('cancelled')
    expect(lib.bytes('Surco prueba.vdjfolder')).toEqual(original('Surco prueba.vdjfolder'))
  })
})

describe('Matching blocks in a new VirtualDJ list', () => {
  const BREAK = { separator: true as const, paths: [] }
  const matching = (tracks: PlaylistTrackRef[]): RekordboxPlaylistEdit => ({
    kind: 'create',
    parentId: 'root',
    name: 'Matching',
    folder: false,
    tracks,
  })
  const withSeparator = (
    lib: ReturnType<typeof library>,
    edit: RekordboxPlaylistEdit,
    path: string,
  ) => applyVirtualdjListOps([{ ...lib.op(edit), separator: { path } as ContentFacts }], lib.deps)
  const rows = (lib: ReturnType<typeof library>) =>
    virtualdjListRows(lib.text('Matching.vdjfolder')).map((r) => r.path)

  // A VirtualDJ list may hold a file twice (noDuplicates="no"), so one blank file serves
  // every break, while a real track still goes in once.
  it("puts Surco's separator at every break and counts only the real tracks", async () => {
    const lib = library()
    const a = lib.track('a.mp3')
    const b = lib.track('b.mp3')
    const c = lib.track('c.mp3')
    const separator = lib.track('Surco separator.mp3', 'blank')
    const result = await withSeparator(
      lib,
      matching([
        BREAK,
        { paths: [a] },
        BREAK,
        { paths: [b] },
        BREAK,
        { paths: [a] },
        BREAK,
        { paths: [join(lib.dir, 'gone.mp3')] },
        BREAK,
        { paths: [c] },
        BREAK,
      ]),
      separator,
    )
    expect(result).toMatchObject({
      ok: true,
      outcomes: [
        { applied: true, report: { added: 3, already: 1, notInCollection: 1, ambiguous: 0 } },
      ],
    })
    expect(rows(lib)).toEqual([a, separator, b, separator, c])
    expect(lib.text('Matching.vdjfolder')).toContain(
      `<song path="${separator}" size="5" idx="1" />`,
    )
  })

  it('leaves the breaks out, never counted as missing, when no separator came with the edit', async () => {
    const lib = library()
    const a = lib.track('a.mp3')
    const b = lib.track('b.mp3')
    const result = await lib.run(matching([{ paths: [a] }, BREAK, { paths: [b] }]))
    expect(result).toMatchObject({
      outcomes: [{ report: { added: 2, already: 0, notInCollection: 0, ambiguous: 0 } }],
    })
    expect(rows(lib)).toEqual([a, b])
  })

  // Matching sends a track shared by two pairs once in each block; with the break between
  // them gone, the second copy would play right after the first.
  it('puts a track shared by two blocks once where their break is lost, but keeps a repeat the DJ asked for back to back', async () => {
    const lib = library()
    const a = lib.track('a.mp3')
    const b = lib.track('b.mp3')
    const c = lib.track('c.mp3')
    const result = await lib.run({
      kind: 'create',
      parentId: 'root',
      name: 'Matching',
      folder: false,
      tracks: [
        { paths: [a] },
        { paths: [b] },
        BREAK,
        { paths: [b] },
        { paths: [c] },
        { paths: [c] },
      ],
      repeats: true,
    })
    expect(rows(lib)).toEqual([a, b, c, c])
    expect(result).toMatchObject({ outcomes: [{ report: { added: 4 } }] })
  })

  it('adds a Matching selection to a list without counting its breaks as missing tracks', async () => {
    const lib = library()
    const a = lib.track('a.mp3')
    const result = await lib.run({
      kind: 'add',
      playlistId: 'Surco escrita',
      tracks: [BREAK, { paths: [a] }, BREAK],
    })
    expect(result).toMatchObject({
      outcomes: [{ report: { added: 1, already: 0, notInCollection: 0, ambiguous: 0 } }],
    })
  })

  // Losing the breaks is better than losing the list, but never silently, and said once: a
  // write that finds VirtualDJ's lists changed works the batch out again.
  it("creates the list without breaks and says why, once, when Surco's separator is gone by the time it is written", async () => {
    const lib = library()
    const a = lib.track('a.mp3')
    const b = lib.track('b.mp3')
    let backups = 0
    const warn = vi.spyOn(log, 'warn').mockImplementation(() => {})
    try {
      const result = await applyVirtualdjListOps(
        [
          {
            ...lib.op(matching([{ paths: [a] }, BREAK, { paths: [b] }])),
            separator: { path: join(lib.dir, 'nowhere', 'Surco separator.mp3') } as ContentFacts,
          },
        ],
        {
          ...lib.deps,
          sessionBackup: async () => {
            if (backups++ === 0) writeFileSync(lib.at('Carpeta.vdjfolder'), 'changed by VirtualDJ')
          },
        },
      )
      expect(backups).toBe(2)
      expect(result).toMatchObject({ outcomes: [{ applied: true, report: { added: 2 } }] })
      expect(rows(lib)).toEqual([a, b])
      expect(warn.mock.calls.filter(([m]) => /without separators/.test(String(m)))).toEqual([
        ["VirtualDJ: new list created without separators: Surco's separator file is gone"],
      ])
    } finally {
      warn.mockRestore()
    }
  })

  // The list is only there if the write goes through; a warning for one that never happened
  // would send the DJ looking for a list VirtualDJ does not have.
  it('says nothing about breaks when the list is never written', async () => {
    const lib = library()
    const a = lib.track('a.mp3')
    const b = lib.track('b.mp3')
    const warn = vi.spyOn(log, 'warn').mockImplementation(() => {})
    try {
      const result = await applyVirtualdjListOps(
        [
          {
            ...lib.op(matching([{ paths: [a] }, BREAK, { paths: [b] }])),
            separator: { path: join(lib.dir, 'nowhere', 'Surco separator.mp3') } as ContentFacts,
          },
        ],
        {
          ...lib.deps,
          sessionBackup: async () => {
            throw new Error('disk full')
          },
        },
      )
      expect(result).toEqual({ ok: false, reason: 'backup-failed' })
      expect(existsSync(lib.at('Matching.vdjfolder'))).toBe(false)
      expect(warn.mock.calls.filter(([m]) => /without separators/.test(String(m)))).toEqual([])
    } finally {
      warn.mockRestore()
    }
  })
})
