import { randomUUID } from 'node:crypto'
import type { DjReadMain } from '../shared/djApi'
import { mediaPathFromUrl } from '../shared/media'
import type { SourceNode, SourcePlaylistEntry } from '../shared/types'
import { editMade, type IdSource, reservedPlaylistIds, trackMade } from './queueMade'
import type { QueueAsk, QueueViewAnswer, QueueViewArg } from './queueView'
import type { RekordboxQueue } from './rekordboxQueue'
import type { EditMade, QueueOp, TrackMade } from './rekordboxQueueOps'

export interface QueueReadDeps {
  queue: Pick<
    RekordboxQueue,
    'queuedOps' | 'flushGeneration' | 'revision' | 'settled' | 'assign' | 'busy'
  >
  view: (arg: QueueViewArg) => Promise<QueueViewAnswer>
  freeIds: (count: number, avoid: string[]) => Promise<string[]>
  allowMedia?: (paths: string[]) => void
}

const showsInPlaylists = (op: QueueOp): boolean => op.kind === 'edit' || op.kind === 'track'

const NO_IDS: IdSource = { playlist: () => '', link: () => '' }

function lacksIds(op: QueueOp): boolean {
  if (op.kind === 'edit') return !op.made && editMade(op.edit, NO_IDS) !== undefined
  if (op.kind === 'track') return !op.made && op.wanted.length > 0
  return false
}

function playlistsMade(op: QueueOp): number {
  if (op.kind === 'edit') return op.edit.kind === 'create' ? 1 : 0
  if (op.kind === 'track') return op.wanted.filter((t) => !t.id).length
  return 0
}

const mediaOf = (entries: SourcePlaylistEntry[]): string[] =>
  entries.flatMap((e) => [
    ...(e.path && !e.separator ? [e.path] : []),
    ...(e.preview?.coverUrl ? [mediaPathFromUrl(e.preview.coverUrl)] : []),
  ])

// The rekordbox reads with what waits in the queue replayed over the library, so every edit
// shows at once and as it will be written. An answer never pairs a library and a queue from
// two sides of a flush: a read waits while one writes, and is asked again if one began or
// ended while it was read.
export function readThroughQueue<R extends DjReadMain>(read: R, deps: QueueReadDeps): R {
  const { queue } = deps

  // An op saved by an older Surco has no ids yet, and the replay shows only what has one. One
  // drawing at a time, for what still lacks them once the ids are back, so two reads at once
  // never show one playlist under two ids. True when the read should look at the queue again.
  let giving: Promise<boolean> | null = null
  const giveIds = (): Promise<boolean> => {
    giving ??= (async () => {
      try {
        const lacking = queue.queuedOps().filter(lacksIds)
        if (lacking.length === 0) return true
        // A batch plans on the very op objects assign records into, long before rekordbox is
        // closed and the generation turns odd: while one runs the ops are shown without what
        // they make, and a read after it draws.
        if (queue.busy()) return false
        const generation = queue.flushGeneration()
        const count = lacking.reduce((n, op) => n + playlistsMade(op), 0)
        const free =
          count === 0 ? [] : await deps.freeIds(count, reservedPlaylistIds(queue.queuedOps()))
        // A flush writes the very op objects assign records into: ids drawn while one ran are
        // dropped, and the read asks again once it settled.
        if (queue.flushGeneration() !== generation || generation % 2 === 1) return true
        // A collection that does not read (a drive unplugged) answers fewer ids than asked: the
        // ops are shown without what they make, and the next read draws again.
        if (free.length < count || queue.busy()) return false
        const still = new Set(
          queue
            .queuedOps()
            .filter(lacksIds)
            .map((op) => op.id),
        )
        const ids = { playlist: () => free.shift() as string, link: randomUUID }
        const made = new Map<string, EditMade | TrackMade>()
        for (const op of lacking) {
          if (!still.has(op.id)) continue
          const given =
            op.kind === 'edit'
              ? editMade(op.edit, ids)
              : op.kind === 'track'
                ? trackMade(op.wanted, ids)
                : undefined
          if (given) made.set(op.id, given)
        }
        if (made.size > 0) queue.assign(made)
        return true
      } finally {
        giving = null
      }
    })()
    return giving
  }

  const through = async <T extends QueueViewAnswer>(
    plain: () => Promise<T>,
    ask: QueueAsk,
    viewed: (answer: T) => void = () => {},
  ): Promise<T> => {
    for (;;) {
      while (queue.flushGeneration() % 2 === 1) await queue.settled()
      const generation = queue.flushGeneration()
      if (!queue.queuedOps().some(showsInPlaylists)) return plain()
      if (queue.queuedOps().some(lacksIds) && (await giveIds())) continue
      const answer = await deps.view({ ops: queue.queuedOps(), revision: queue.revision(), ask })
      if (queue.flushGeneration() === generation) {
        viewed(answer as T)
        return answer as T
      }
    }
  }

  return {
    ...read,
    tree: () => through<SourceNode[]>(async () => read.tree(), { kind: 'tree' }),
    // The plain read grants its own files and covers; the view's rows need the same to play.
    playlist: (id: string) =>
      through<SourcePlaylistEntry[]>(
        async () => read.playlist(id),
        { kind: 'playlist', id },
        (entries) => deps.allowMedia?.(mediaOf(entries)),
      ),
    membership: (paths: string[]) =>
      through<Record<string, string[]>>(async () => read.membership(paths), {
        kind: 'membership',
        paths,
      }),
  }
}
