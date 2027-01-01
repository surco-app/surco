import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { loadSqlJs } from './engine'
import { engineRowFinder } from './engineRows'
import type { LibraryRow } from './heldMoves'
import { type PathMatchOptions, pathKey } from './libraryPathKey'
import { isAmbiguous, openRekordboxDb, rekordboxRawKey, trackFinder } from './rekordboxDb'
import { crateTrackPaths, seratoPathOn, seratoRootOf } from './seratoCrateFile'
import { seratoDatabasePaths } from './seratoDatabaseWrite'
import type { SeratoLibraryRoot } from './seratoLibrary'
import { createSeratoDraft } from './seratoLibraryWrite'
import { findEntries } from './traktorNml'
import { traktorFileKey } from './traktorPatchQueue'
import { parseVirtualdjDatabase } from './virtualdjDatabase'
import { type VirtualdjRoot, virtualdjPathOf } from './virtualdjLibrary'
import { createVirtualdjDraft, virtualdjDatabaseOf } from './virtualdjLibraryWrite'
import { virtualdjPathKey } from './virtualdjPaths'
import { virtualdjListed } from './virtualdjTrackWrite'

// Where each library has the files of a move, read right before writing it. They look a file up
// as the writer of their program does, and throw when the library cannot be read.
type Rows = Promise<(LibraryRow | undefined)[]>

const oneSize = (sizes: (number | null)[]): number | null =>
  sizes.every((size) => size === sizes[0]) ? sizes[0] : null

const LISTED: LibraryRow = { row: false, bytes: null }

export async function rekordboxRows(
  collection: string,
  paths: string[],
  options: PathMatchOptions = {},
): Rows {
  const db = openRekordboxDb(collection, { readonly: true, key: await rekordboxRawKey(collection) })
  if (!db) throw new Error(`rekordbox collection unreadable: ${collection}`)
  try {
    const trackOf = trackFinder(db)
    const sizeOf = db.prepare('SELECT FileSize FROM djmdContent WHERE ID = ?').pluck()
    return paths.map((path) => {
      const match = trackOf(path, { ...options, quiet: true })
      if (match === null) return undefined
      const ids = isAmbiguous(match) ? match.ambiguous : [match.id]
      return { row: true, bytes: oneSize(ids.map((id) => sizeOf.get(id) as number | null)) }
    })
  } finally {
    db.close()
  }
}

export async function engineRows(
  libraryDir: string,
  paths: string[],
  options: PathMatchOptions = {},
): Rows {
  const SQL = await loadSqlJs()
  const db = new SQL.Database(await readFile(join(libraryDir, 'Database2', 'm.db')))
  try {
    const rows = (db.exec('SELECT path, fileBytes FROM Track')[0]?.values ?? []).map(
      ([path, bytes]) => ({ path: String(path), bytes: bytes === null ? null : Number(bytes) }),
    )
    const find = engineRowFinder(libraryDir, rows)
    const key = pathKey(options)
    return paths.map((path) => {
      const found = find(path, key)
      return found.length > 0 ? { row: true, bytes: oneSize(found.map((r) => r.bytes)) } : undefined
    })
  } finally {
    db.close()
  }
}

export async function traktorRows(nmlPath: string, keys: string[]): Rows {
  const held = new Set(
    findEntries(await readFile(nmlPath, 'utf8')).map((e) =>
      traktorFileKey(e.volume, e.dir, e.file),
    ),
  )
  return keys.map((key) => (held.has(key) ? { row: true, bytes: null } : undefined))
}

export async function seratoRows(roots: SeratoLibraryRoot[], paths: string[]): Rows {
  const draft = createSeratoDraft()
  const read = new Map<string, { rows: Set<string>; listed: Set<string> }>()
  const libraryOf = (root: SeratoLibraryRoot) => {
    const known = read.get(root.dir)
    if (known) return known
    const database = draft.read(join(root.dir, 'database V2'))
    const rows = database ? seratoDatabasePaths(database) : new Set<string>()
    if (!rows) throw new Error(`Serato library unreadable: ${root.dir}`)
    const crates = join(root.dir, 'Subcrates')
    const listed = draft
      .list(crates)
      .filter((name) => name.endsWith('.crate'))
      .flatMap((name) => crateTrackPaths(draft.read(join(crates, name)) ?? new Uint8Array()) ?? [])
    const made = { rows, listed: new Set(listed.map((path) => path.normalize('NFC'))) }
    read.set(root.dir, made)
    return made
  }
  return paths.map((path) => {
    const root = seratoRootOf(path, roots)
    if (!root) return undefined
    const { rows, listed } = libraryOf(root)
    const at = seratoPathOn(path, root).normalize('NFC')
    if (rows.has(at)) return { row: true, bytes: null }
    return listed.has(at) ? LISTED : undefined
  })
}

export async function virtualdjRows(roots: VirtualdjRoot[], paths: string[]): Rows {
  const draft = createVirtualdjDraft()
  const sizes = new Map(
    roots.flatMap((root) =>
      parseVirtualdjDatabase(draft.read(virtualdjDatabaseOf(root)) ?? '').map(
        (song) => [virtualdjPathKey(virtualdjPathOf(root, song.path)), song.size] as const,
      ),
    ),
  )
  const listed = virtualdjListed(roots)
  return paths.map((path) => {
    const size = sizes.get(virtualdjPathKey(path))
    if (size !== undefined) return { row: true, bytes: size }
    return listed(path) ? LISTED : undefined
  })
}
