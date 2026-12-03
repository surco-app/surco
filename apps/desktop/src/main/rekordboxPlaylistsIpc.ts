import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { realpath } from 'node:fs/promises'
import { ipcMain } from 'electron'
import type { DjEditMain, DjReadMain, MatchingPairEdit } from '../shared/djApi'
import { mediaPathFromUrl } from '../shared/media'
import type { RekordboxEditResult, RekordboxPlaylistEdit } from '../shared/types'
import { pathAliasesOf } from './libraryPathKey'
import { serialLibraryFlush } from './libraryTagSync'
import { applyEditOps, type PlaylistEditHost } from './playlistEditApply'
import { rekordboxRawKey } from './rekordboxDb'
import { readNodeStamps } from './rekordboxMasterXml'
import type { RekordboxQueue } from './rekordboxQueue'
import type { EditOp, MatchOp, QueueOp } from './rekordboxQueueOps'
import type { RekordboxReadAnswer, RekordboxReadArg, RekordboxReadName } from './rekordboxReads'
import { readRekordbox } from './worker'

export type { PlaylistEditHost } from './playlistEditApply'
export { collectionMemo, withCollection } from './rekordboxCollection'

// Whether to offer rekordbox in the rail. Asked on every focus, so it only looks for the
// file: decrypting it runs the SQLCipher key derivation in the main process, for every
// user with rekordbox installed, each time Surco comes back. A file that is there but
// does not read is offered anyway, and its tree says it could not be read.
export function collectionAvailable(path: string): boolean {
  return path !== '' && existsSync(path)
}

export interface RekordboxReadHost {
  allowMedia?: (paths: string[]) => void
}

function editStamps(collectionPath: string, edit: RekordboxPlaylistEdit): Record<string, number> {
  if (edit.kind === 'create') return {}
  const stamp = readNodeStamps(collectionPath)[edit.playlistId]
  return stamp === undefined ? {} : { [edit.playlistId]: stamp }
}

export async function keyOf(path: string): Promise<string | undefined> {
  return path ? rekordboxRawKey(path).catch(() => undefined) : undefined
}

export function rekordboxRead(
  collection: () => string,
  membershipCollection: () => string,
  host: RekordboxReadHost,
): DjReadMain {
  const read = async <N extends RekordboxReadName>(
    path: string,
    name: N,
    arg: RekordboxReadArg<N>,
  ): Promise<RekordboxReadAnswer<N>> => readRekordbox(path, await keyOf(path), name, arg)
  return {
    available: () => collectionAvailable(collection()),
    tree: () => read(collection(), 'tree', undefined),
    recentCount: () => read(collection(), 'recentCount', undefined),
    trackCount: () => read(collection(), 'trackCount', undefined),
    // Update retags the copy the editor found in this collection, and main writes only
    // files it granted.
    collection: async () => {
      const rows = await read(collection(), 'collection', undefined)
      host.allowMedia?.(rows.flatMap((r) => (r.path ? [r.path] : [])))
      return rows
    },
    matching: () => read(collection(), 'matching', undefined),
    playedTogether: (playlistIds: string[]) => read(collection(), 'playedTogether', playlistIds),
    playlist: async (id: string) => {
      const entries = await read(collection(), 'playlist', id)
      host.allowMedia?.(
        entries.flatMap((e) => [
          ...(e.path && !e.separator ? [e.path] : []),
          ...(e.preview?.coverUrl ? [mediaPathFromUrl(e.preview.coverUrl)] : []),
        ]),
      )
      return entries
    },
    membership: (paths: string[]) => read(membershipCollection(), 'membership', paths),
  }
}

export interface RekordboxEditHost extends PlaylistEditHost {
  queue: PlaylistEditHost['queue'] & Pick<RekordboxQueue, 'queuedOps'>
}

// The collection path is resolved on every call, not captured once: the user can change
// the override in Settings while Surco runs.
export function rekordboxEdit(collection: () => string, host: RekordboxEditHost): DjEditMain {
  const run = (path: string, ops: QueueOp[]) => applyEditOps(host, ops, path)
  // A pair still waiting for rekordbox to close never reached it: the opposite step takes the
  // waiting one out of the queue and is done, rather than waiting too and leaving the partner
  // shown as pending until rekordbox closes.
  const takeBack = (action: MatchOp['action'], [a, b]: [string, string]): boolean => {
    const waiting = host.queue
      .queuedOps()
      .find(
        (op) =>
          op.kind === 'match' &&
          op.action !== action &&
          ((op.pair[0] === a && op.pair[1] === b) || (op.pair[0] === b && op.pair[1] === a)),
      )
    if (waiting) host.queue.drop(waiting.id)
    return waiting !== undefined
  }
  const runMatches = async (
    path: string,
    action: MatchOp['action'],
    pairs: MatchingPairEdit[],
  ): Promise<RekordboxEditResult[]> => {
    const takenBack = pairs.map(({ pair }) => takeBack(action, pair))
    const ops = pairs.flatMap(({ pair, label }, i): MatchOp[] =>
      takenBack[i] ? [] : [{ id: randomUUID(), kind: 'match', action, pair, label }],
    )
    const written = ops.length > 0 ? await run(path, ops) : []
    let at = 0
    return takenBack.map((done) => (done ? { applied: true } : written[at++]))
  }
  return {
    hasSeparator: async () => {
      const path = collection()
      return readRekordbox(path, await keyOf(path), 'hasSeparator', undefined)
    },
    // Queued behind any other library write (a conversion's repoint, a review's sync): they
    // touch the same master.db, and the write's transaction spans an await, so two at once
    // would block each other on SQLite's busy timeout.
    save: (edit: RekordboxPlaylistEdit, label: string | undefined) =>
      serialLibraryFlush(async (): Promise<RekordboxEditResult> => {
        const path = collection()
        if (!path) return { applied: false, reason: 'unreadable' }
        const op: EditOp = {
          id: randomUUID(),
          kind: 'edit',
          edit,
          stamps: editStamps(path, edit),
          ...(label ? { label } : {}),
        }
        return (await run(path, [op]))[0]
      }),
    match: (action, pair, label) =>
      serialLibraryFlush(async (): Promise<RekordboxEditResult> => {
        const path = collection()
        if (!path) return { applied: false, reason: 'unreadable' }
        return (await runMatches(path, action, [{ pair, label }]))[0]
      }),
    matchAll: (action, pairs) =>
      serialLibraryFlush(async (): Promise<RekordboxEditResult[]> => {
        const path = collection()
        if (!path) return pairs.map(() => ({ applied: false, reason: 'unreadable' }))
        return runMatches(path, action, pairs)
      }),
  }
}

export function registerPathAliasesIpc(): void {
  // Rows dragged out of the list and dropped back in come with the OS's spelling of their
  // files, which may be resolved through the symlinked music folder.
  ipcMain.handle('library:pathAliases', (_e, paths: unknown) =>
    pathAliasesOf(paths, { realPath: (p: string) => realpath(p) }),
  )
}
