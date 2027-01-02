import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import type { BrokenFile, BrokenStore } from '../shared/recovery'
import type { CopyReason, LibraryCopy } from '../shared/types'
import { backupOf, collectionKey } from './libraryBackups'
import { holdsCopyIn } from './recoveryFiles'
import { writeBackup } from './rekordboxSessionBackup'
import { renameWithRetry } from './renameRetry'

export const HISTORY_KEEP = 5

const PARTIAL = '.partial'
const MANIFEST = 'copy.json'
const ASIDE = '.aside'
const STAGED = '.staged'
const HELD = '.held'

function historyRoot(collectionPath: string): string {
  return join(dirname(backupOf(collectionPath, 'backup')), 'history')
}

function restoreRoot(collectionPath: string): string {
  return join(dirname(backupOf(collectionPath, 'backup')), 'history-restore')
}

export function copyFolder(copy: LibraryCopy): string {
  return copy.reason === 'restore'
    ? restoreRoot(copy.collectionPath)
    : join(historyRoot(copy.collectionPath), copy.id)
}

function besideCollection(collectionPath: string, target: unknown): boolean {
  return (
    typeof target === 'string' &&
    collectionKey(dirname(target)) === collectionKey(dirname(collectionPath)) &&
    basename(target) !== '..' &&
    basename(target) !== '.'
  )
}

function isCopy(value: unknown): value is LibraryCopy {
  const copy = value as Partial<LibraryCopy> | null
  return (
    typeof copy?.id === 'string' &&
    typeof copy.collectionPath === 'string' &&
    typeof copy.takenAt === 'number' &&
    typeof copy.reason === 'string' &&
    Array.isArray(copy.files) &&
    copy.files.every(
      (file) =>
        typeof file?.name === 'string' &&
        file.name === basename(file.name) &&
        file.name !== '..' &&
        besideCollection(copy.collectionPath as string, file.target),
    ) &&
    (copy.absent === undefined ||
      (Array.isArray(copy.absent) &&
        copy.absent.every((t) => besideCollection(copy.collectionPath as string, t))))
  )
}

async function readCopy(folder: string): Promise<LibraryCopy | null> {
  try {
    const copy: unknown = JSON.parse(await readFile(join(folder, MANIFEST), 'utf8'))
    return isCopy(copy) ? copy : null
  } catch {
    return null
  }
}

export async function listCopies(collectionPath: string): Promise<LibraryCopy[]> {
  const root = historyRoot(collectionPath)
  const names = await readdir(root).catch(() => [] as string[])
  const copies: LibraryCopy[] = []
  for (const name of names) {
    if (name.endsWith(PARTIAL) || name.endsWith(ASIDE)) continue
    const copy = await readCopy(join(root, name))
    if (copy) copies.push(copy)
  }
  return copies.sort((a, b) => b.takenAt - a.takenAt)
}

export async function restoreSlot(collectionPath: string): Promise<LibraryCopy | null> {
  return readCopy(restoreRoot(collectionPath))
}

function describeCopy(
  collectionPath: string,
  companions: string[],
  reason: CopyReason,
  now: number,
): LibraryCopy {
  const restore = reason === 'restore'
  const targets = [collectionPath, ...companions]
  const kept = targets.filter((t) => (!restore && t === collectionPath) || existsSync(t))
  const absent = restore ? targets.filter((t) => !kept.includes(t)) : []
  return {
    id: String(now),
    collectionPath,
    takenAt: now,
    reason,
    files: kept.map((target) => ({ name: basename(target), target })),
    ...(absent.length > 0 && { absent }),
  }
}

async function writeCopy(copy: LibraryCopy, folder: string): Promise<void> {
  const partial = `${folder}${PARTIAL}`
  await rm(partial, { recursive: true, force: true })
  try {
    await mkdir(partial, { recursive: true })
    for (const file of copy.files) await writeBackup(file.target, join(partial, file.name))
    await writeFile(join(partial, MANIFEST), JSON.stringify(copy))
    await swapIn(partial, folder)
  } catch (err) {
    await rm(partial, { recursive: true, force: true })
    throw err
  }
}

async function swapIn(from: string, folder: string): Promise<void> {
  const aside = `${folder}${ASIDE}`
  await rm(aside, { recursive: true, force: true })
  const had = existsSync(folder)
  if (had) await renameWithRetry(folder, aside)
  try {
    await renameWithRetry(from, folder)
  } catch (err) {
    if (had) await renameWithRetry(aside, folder)
    throw err
  }
  await rm(aside, { recursive: true, force: true })
}

export async function takeCopy(
  collectionPath: string,
  companions: string[],
  reason: CopyReason,
  now: number = Date.now(),
): Promise<LibraryCopy> {
  const copy = describeCopy(collectionPath, companions, reason, now)
  await writeCopy(copy, copyFolder(copy))
  if (reason !== 'restore') await prune(collectionPath)
  return copy
}

export interface StagedRestoreCopy {
  copy: LibraryCopy
  folder: string
  commit: () => Promise<void>
  discard: () => Promise<void>
}

export async function stageRestoreCopy(
  collectionPath: string,
  companions: string[],
  now: number = Date.now(),
): Promise<StagedRestoreCopy> {
  await recoverRestoreSlot(collectionPath)
  const copy = describeCopy(collectionPath, companions, 'restore', now)
  const staged = `${restoreRoot(collectionPath)}${STAGED}`
  await writeCopy(copy, staged)
  return {
    copy,
    folder: staged,
    commit: () => swapIn(staged, copyFolder(copy)),
    discard: () => rm(staged, { recursive: true, force: true }),
  }
}

async function sameAsLibrary(copy: LibraryCopy, folder: string): Promise<boolean> {
  if (copy.absent?.some((target) => existsSync(target))) return false
  for (const file of copy.files) {
    const [kept, live] = await Promise.all([
      readFile(join(folder, file.name)),
      readFile(file.target).catch(() => null),
    ])
    if (!live?.equals(kept)) return false
  }
  return true
}

export async function recoverRestoreSlot(collectionPath: string): Promise<void> {
  const slot = restoreRoot(collectionPath)
  const aside = `${slot}${ASIDE}`
  const staged = `${slot}${STAGED}`
  if (!existsSync(slot) && existsSync(aside)) await renameWithRetry(aside, slot)
  const left = await readCopy(staged)
  if (left && !(await sameAsLibrary(left, staged))) {
    const current = await readCopy(slot)
    if (!current || left.takenAt > current.takenAt) await swapIn(staged, slot)
  }
  await rm(staged, { recursive: true, force: true })
  await rm(aside, { recursive: true, force: true })
}

// rekordbox, Traktor and Engine keep one copy per file, which their next write takes the place of:
// the one a hold sends the DJ to is kept under another name before that. One that nobody wrote down,
// as in Surco 1.62, is the one there is.
export async function keepHeldCopies(
  collectionPath: string,
  broke: BrokenStore[],
): Promise<BrokenStore[]> {
  const only = backupOf(collectionPath, 'backup')
  const folder = join(historyRoot(collectionPath), `${Date.now()}${HELD}`)
  const named = async ({ path, copies }: BrokenFile): Promise<BrokenFile> => {
    const kept: BrokenFile['copies'] = []
    for (const copy of copies) {
      if (copy.path !== backupOf(path, 'backup') || !existsSync(copy.path)) {
        kept.push(copy)
        continue
      }
      const to = join(folder, basename(dirname(copy.path)), basename(path))
      await writeBackup(copy.path, to)
      kept.push({ ...copy, path: to })
    }
    return { path, copies: kept }
  }
  const stores: BrokenStore[] = []
  for (const store of broke) {
    const files =
      store.unknown && store.files.length === 0 && existsSync(only)
        ? [{ path: collectionPath, copies: [{ path: only, at: (await stat(only)).ctimeMs }] }]
        : store.files
    stores.push({ ...store, files: await Promise.all(files.map(named)) })
  }
  return stores
}

async function prune(collectionPath: string): Promise<void> {
  const root = historyRoot(collectionPath)
  for (const name of await readdir(root).catch(() => [] as string[]))
    if (name.endsWith(PARTIAL) || (name.endsWith(HELD) && !holdsCopyIn(join(root, name))))
      await rm(join(root, name), { recursive: true, force: true })
  const stale = (await listCopies(collectionPath)).slice(HISTORY_KEEP)
  for (const copy of stale) await rm(copyFolder(copy), { recursive: true, force: true })
}
