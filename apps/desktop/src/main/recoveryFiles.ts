import { existsSync, lstatSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, sep } from 'node:path'
import type { BrokenFile, BrokenStore, LibraryStore } from '../shared/recovery'

// What one write left neither saved nor undone, with the copy it took of each before it. None when
// there was nothing to copy, so what is there now only has to go.
export interface LeftFile {
  path: string
  copy: string | null
}

export interface LeftStore {
  store: LibraryStore
  files: LeftFile[]
  unknown?: true
}

// What a write put there that was not there before it. Of a folder that does not answer, as on a
// disk that went away, nobody knows yet.
export const toMoveOut = (paths: Iterable<string>): LeftFile[] =>
  [...new Set(paths)]
    .filter((path) => existsSync(path) || !existsSync(dirname(path)))
    .map((path) => ({ path, copy: null }))

export const toPutBack = (copies: Iterable<[path: string, copy: string]>): LeftFile[] =>
  [...copies].map(([path, copy]) => ({ path, copy }))

// Changes with each write of the file, or of anything in the folder; empty when it is not there.
export function stampOf(path: string): string {
  try {
    const at = statSync(path)
    const inside = at.isDirectory() ? readdirSync(path, { recursive: true, encoding: 'utf8' }) : []
    return [at, ...inside.map((name) => lstatSync(join(path, name)))]
      .map(({ ino, size, mtimeMs }) => `${ino} ${size} ${mtimeMs}`)
      .join('\n')
  } catch {
    return ''
  }
}

// What is still to be put back after a write that went in: what it did not write, which is as it
// was before, and what had to go and is still there.
export const leftUnwritten = (files: BrokenFile[], before: Map<string, string>): BrokenFile[] =>
  files.filter(({ path, copies }) => {
    const now = stampOf(path)
    return now === before.get(path) && (now !== '' || copies.some((copy) => copy.path))
  })

// A later write that breaks adds its own copies and takes nothing away: whether the DJ had put a
// file back by then cannot be told from the file, so he is given both.
export function joinBroken(before: BrokenStore[], now: LeftStore[], at: number): BrokenStore[] {
  const stores = new Map(before.map((b) => [b.store, b]))
  for (const later of now) {
    const first = stores.get(later.store)
    // Nobody knows which copy is the first, and any later one may be of what broke.
    if (first?.unknown && first.files.length === 0) continue
    const files = new Map(first?.files.map((file) => [file.path, file]))
    for (const { path, copy } of later.files)
      files.set(path, { path, copies: [...(files.get(path)?.copies ?? []), { path: copy, at }] })
    stores.set(later.store, { ...later, ...first, files: [...files.values()] })
  }
  return [...stores.values()]
}

// The copies a hold sends the DJ to, which no rotation may clear. Each queue says its own.
const holds = new Set<() => BrokenStore[]>()

export function keepCopiesOf(hold: () => BrokenStore[]): void {
  holds.add(hold)
}

const held = (): BrokenFile[] => [...holds].flatMap((hold) => hold()).flatMap(({ files }) => files)

// Whether following the steps of a hold takes this file back to an earlier copy.
export const mayGoBack = (file: string): boolean => held().some(({ path }) => path === file)

export const holdsCopyIn = (folder: string): boolean =>
  held().some(({ copies }) => copies.some(({ path }) => path?.startsWith(folder + sep)))
