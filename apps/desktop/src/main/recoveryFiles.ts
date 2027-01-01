import { existsSync, statSync } from 'node:fs'
import { dirname, sep } from 'node:path'
import type { BrokenFile, BrokenStore } from '../shared/recovery'

// Null when the disk does not answer, which is not the same as the file not being there.
function stampOf(path: string): string | null {
  const stat = statSync(path, { throwIfNoEntry: false })
  if (stat) return `${stat.mtimeMs} ${stat.size}`
  return existsSync(dirname(path)) ? 'gone' : null
}

const leftOf = (paths: Iterable<string>): BrokenFile['left'] =>
  Object.fromEntries([...paths].map((path) => [path, stampOf(path)]))

// What a write put there that was not there before it. Of a folder that does not answer, as on a
// disk that went away, nobody knows yet.
export const toMoveOut = (paths: Iterable<string>): BrokenFile[] =>
  [...new Set(paths)]
    .filter((path) => existsSync(path) || !existsSync(dirname(path)))
    .map((path) => ({ path, copy: null, left: leftOf([path]) }))

export const toPutBack = (copies: Iterable<[path: string, copy: string]>): BrokenFile[] =>
  [...copies].map(([path, copy]) => ({ path, copy, left: leftOf([path]) }))

export const folderToPutBack = (
  path: string,
  copy: string,
  touched: Iterable<string>,
): BrokenFile => ({ path, copy, folder: true, left: leftOf(touched) })

// True once nothing of it is as the failed write left it: the DJ put it back, or the program did.
function mended({ left }: BrokenFile): boolean {
  const all = Object.entries(left)
  return (
    all.length > 0 &&
    all.every(([path, was]) => {
      const now = was === null ? null : stampOf(path)
      return now !== null && now !== was
    })
  )
}

// What of a hold still needs its first copy, asked before anything is written again: a write over
// a file that is still broken copies the broken one, so the good copy is the first.
export const stillBroken = (broke: BrokenStore[]): BrokenStore[] =>
  broke.map((store) => ({ ...store, files: store.files.filter((file) => !mended(file)) }))

// What a later write broke joins what was broken before it, path by path. `before` holds only what
// nobody had put right, whose copy is the good one.
export function joinBroken(before: BrokenStore[], now: BrokenStore[]): BrokenStore[] {
  const stores = new Map(before.map((b) => [b.store, b]))
  for (const later of now) {
    const first = stores.get(later.store)
    if (!first) {
      stores.set(later.store, later)
      continue
    }
    // Any copy made since may be of what broke and nobody wrote down.
    if (first.unknown) continue
    if (later.unknown) {
      if (first.files.length === 0) stores.set(later.store, later)
      continue
    }
    const files = new Map(first.files.map((file) => [file.path, file]))
    for (const file of later.files) {
      const earlier = files.get(file.path)
      files.set(file.path, earlier ? { ...file, copy: earlier.copy } : file)
    }
    stores.set(later.store, { ...first, files: [...files.values()] })
  }
  return [...stores.values()]
}

// The copies a hold sends the DJ to, which no later write may throw away or write over. Each queue
// says its own.
const holds = new Set<() => BrokenStore[]>()

export function keepCopiesOf(hold: () => BrokenStore[]): void {
  holds.add(hold)
}

const held = (): BrokenFile[] => [...holds].flatMap((hold) => hold()).flatMap(({ files }) => files)

export const holdsCopyIn = (folder: string): boolean =>
  held().some(({ copy }) => copy?.startsWith(folder + sep))

// For the programs with one copy per file, which the next write replaces.
export const keepsCopyOf = (path: string): boolean =>
  held().some((file) => file.copy !== null && file.path === path && !mended(file))
