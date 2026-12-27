import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { realpath } from 'node:fs/promises'
import { ipcMain } from 'electron'
import log from 'electron-log/main'
import type { DjEditMain, DjReadMain, MatchingPairEdit } from '../shared/djApi'
import { mediaPathFromUrl } from '../shared/media'
import type { RekordboxEditResult, RekordboxPlaylistEdit } from '../shared/types'
import { pathAliasesOf } from './libraryPathKey'
import { serialLibraryFlush } from './libraryTagSync'
import { applyEditOps, type PlaylistEditHost } from './playlistEditApply'
import { membershipFollowingQueue } from './queuedMembership'
import { editMade, reservedPlaylistIds } from './queueMade'
import type { QueueReadDeps } from './queueRead'
import type { QueueViewAnswer, QueueViewArg } from './queueView'
import type { ContentFacts } from './rekordboxContentAdd'
import { rekordboxRawKey } from './rekordboxDb'
import { readNodeStamps } from './rekordboxMasterXml'
import type { RekordboxQueue } from './rekordboxQueue'
import type { EditOp, MatchOp, QueueOp } from './rekordboxQueueOps'
import type { RekordboxReadAnswer, RekordboxReadArg, RekordboxReadName } from './rekordboxReads'
import { surcoSeparatorFacts, surcoSeparatorFor } from './surcoSeparator'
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
  if (edit.kind === 'create' || edit.kind === 'sortNodes') return {}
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

// What readThroughQueue asks the worker for, on the collection the queue is for. The playlists
// field asks for a converted file by its new name, and while its repoint waits the library still
// lists the file it comes from.
export function rekordboxQueueReads(
  collection: () => string,
  queuedMoves: () => ReadonlyMap<string, string>,
): Pick<QueueReadDeps, 'view' | 'freeIds'> {
  const view = async (arg: QueueViewArg): Promise<QueueViewAnswer> => {
    const path = collection()
    if (!path) return arg.ask.kind === 'membership' ? {} : []
    return readRekordbox(path, await keyOf(path), 'queueView', arg)
  }
  return {
    view: (arg) =>
      arg.ask.kind === 'membership'
        ? membershipFollowingQueue(
            async (paths) =>
              (await view({ ...arg, ask: { kind: 'membership', paths } })) as Record<
                string,
                string[]
              >,
            queuedMoves,
          )(arg.ask.paths)
        : view(arg),
    freeIds: async (count, avoid) => {
      const path = collection()
      return readRekordbox(path, await keyOf(path), 'freePlaylistIds', { count, avoid })
    },
  }
}

export interface RekordboxEditHost extends PlaylistEditHost {
  queue: PlaylistEditHost['queue'] & Pick<RekordboxQueue, 'queuedOps' | 'busy'>
  separator?: () => Promise<ContentFacts | null>
  viewCollection?: () => string
}

// The collection path is resolved on every call, not captured once: the user can change
// the override in Settings while Surco runs.
export function rekordboxEdit(collection: () => string, host: RekordboxEditHost): DjEditMain {
  const run = (path: string, ops: QueueOp[]) => applyEditOps(host, ops, path)
  const samePair = ([a, b]: [string, string], [c, d]: [string, string]): boolean =>
    (a === c && b === d) || (a === d && b === c)
  const waitingOpposite = (action: MatchOp['action'], pair: [string, string]) =>
    host.queue
      .queuedOps()
      .filter(
        (op): op is MatchOp =>
          op.kind === 'match' && op.action !== action && samePair(op.pair, pair),
      )
  // A pair still waiting for rekordbox to close is taken back by the opposite step: every waiting
  // one goes, since any left would be written on close and undo this step, and the new one is
  // written only if rekordbox does not already stand as asked, since rekordbox writes its own
  // Matching while it is open and may no longer be as it was queued against. Left as is, both
  // would wait and the partner would show as pending until it closes.
  // Unread, nothing is taken back and the step waits behind the other, which still ends right.
  // So too when a flush is under way once the read is back: it may have written the waiting
  // step after the read, which then no longer says how rekordbox stands.
  const runMatches = async (
    path: string,
    action: MatchOp['action'],
    pairs: MatchingPairEdit[],
  ): Promise<RekordboxEditResult[]> => {
    const read = pairs.some(({ pair }) => waitingOpposite(action, pair).length > 0)
      ? await readRekordbox(path, await keyOf(path), 'matching', undefined).catch(() => null)
      : null
    const written = host.queue.busy() ? null : read
    const firstOf = pairs.map(({ pair }, i) =>
      pairs.findIndex((other, j) => j <= i && samePair(other.pair, pair)),
    )
    const done: (RekordboxEditResult | undefined)[] = []
    const ops: MatchOp[] = []
    const opOf: number[] = []
    pairs.forEach(({ pair, label }, i) => {
      if (firstOf[i] !== i) return
      const waiting = waitingOpposite(action, pair)
      if (written && waiting.length > 0) {
        for (const op of waiting) host.queue.drop(op.id)
        if (written.some((p) => samePair(p, pair)) === (action === 'add')) {
          done[i] = { applied: true }
          return
        }
      }
      opOf[i] = ops.push({ id: randomUUID(), kind: 'match', action, pair, label }) - 1
    })
    const results = ops.length > 0 ? await run(path, ops) : []
    return firstOf.map((first) => done[first] ?? results[opOf[first]])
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
        // Taken before making Surco's separator, so a change during the wait refuses the edit.
        const stamps = editStamps(path, edit)
        const separator = await surcoSeparatorFor(
          edit,
          async () => readRekordbox(path, await keyOf(path), 'ownSeparator', undefined),
          host.separator ?? surcoSeparatorFacts,
          'rekordbox',
        )
        // The id is checked free here, while the tree shows the collection the view reads. Were
        // they ever two, a reserved id could clash with a playlist the DJ sees.
        const viewed = edit.kind === 'create' ? host.viewCollection?.() : undefined
        if (viewed !== undefined && viewed !== path)
          log.warn(
            `rekordbox playlist create draws its id from ${path} while the view reads ${viewed}`,
          )
        // A collection that does not read here cannot take the edit either; the write reports
        // that, so the edit goes on without ids rather than failing for them.
        const [playlistId] =
          edit.kind === 'create'
            ? await readRekordbox(path, await keyOf(path), 'freePlaylistIds', {
                count: 1,
                avoid: reservedPlaylistIds(host.queue.queuedOps()),
              }).catch((err: unknown) => {
                // Queued without an id, the create still works; a later step gives it one.
                log.warn('rekordbox playlist create queued without its id', err)
                return []
              })
            : []
        const made =
          edit.kind === 'create' && playlistId === undefined
            ? undefined
            : editMade(edit, { playlist: () => playlistId, link: randomUUID })
        const op: EditOp = {
          id: randomUUID(),
          kind: 'edit',
          edit,
          stamps,
          ...(made ? { made } : {}),
          ...(label ? { label } : {}),
          ...(separator ? { separator } : {}),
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
