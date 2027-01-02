import { randomUUID } from 'node:crypto'
import { basename } from 'node:path'
import type { LibraryTagSync, LibraryTagUpdate, MusicReviewField, TagChange } from '../shared/types'
import { landedOf } from './libraryTagSync'
import type { QueueApply, RekordboxQueue } from './rekordboxQueue'
import type { TagsOp } from './rekordboxQueueOps'
import { stillWaiting } from './rekordboxQueueWatch'
import { seratoLibraryHas } from './seratoCrateEdits'
import { seratoRootOf } from './seratoCrateFile'
import type { SeratoTagField } from './seratoDatabaseWrite'
import type { SeratoLibraryRoot } from './seratoLibrary'

const SERATO_FIELD: Partial<Record<MusicReviewField, SeratoTagField>> = {
  title: 'tsng',
  artist: 'tart',
  album: 'talb',
  genre: 'tgen',
}

// holds says which files Serato will have when the ops apply: a move queued with them lands
// first, so a replaced file's new path counts though Serato still holds the old one.
export function seratoTagOps(
  updates: LibraryTagUpdate[],
  roots: SeratoLibraryRoot[],
  holds: (path: string) => boolean = seratoLibraryHas(roots),
): TagsOp[] {
  return updates.flatMap((update): TagsOp[] => {
    const fields: TagsOp['fields'] = {}
    const from: NonNullable<TagsOp['from']> = {}
    for (const [field, change] of Object.entries(update.fields) as [
      MusicReviewField,
      TagChange | undefined,
    ][]) {
      const tag = SERATO_FIELD[field]
      if (!tag || !change) continue
      fields[tag] = change.to
      from[tag] = change.from
    }
    if (Object.keys(fields).length === 0) return []
    if (!seratoRootOf(update.path, roots) || !holds(update.path)) return []
    return [
      {
        id: randomUUID(),
        kind: 'tags',
        path: update.path,
        label: basename(update.path),
        fields,
        from,
      },
    ]
  })
}

export async function syncSeratoTags(
  updates: LibraryTagUpdate[],
  deps: TagQueueDeps & { enabled: boolean; roots: () => SeratoLibraryRoot[] },
): Promise<LibraryTagSync> {
  if (!deps.enabled) return { outcome: 'nothing' }
  const roots = deps.roots()
  if (roots.length === 0) return { outcome: 'missing' }
  return syncTagOps(seratoTagOps(updates, roots), deps)
}

export type TagQueueDeps = {
  queue: Pick<RekordboxQueue, 'enqueue' | 'apply' | 'drop' | 'queuedOps'>
  isRunning: () => Promise<boolean>
  onWaiting: () => void
  onApplied: (result: QueueApply) => void
}

export async function syncTagOps(ops: TagsOp[], deps: TagQueueDeps): Promise<LibraryTagSync> {
  if (ops.length === 0) return { outcome: 'nothing' }
  deps.queue.enqueue(ops)
  const pathOf = new Map(
    deps.queue
      .queuedOps()
      .flatMap((op) =>
        op.kind === 'edit' || op.kind === 'match' ? [] : [[op.id, op.path] as const],
      ),
  )
  let result: QueueApply
  try {
    result = await deps.queue.apply(async () => !(await deps.isRunning()))
  } catch (err) {
    for (const op of ops) deps.queue.drop(op.id)
    throw err
  }
  if (stillWaiting(result)) {
    deps.onWaiting()
    return { outcome: 'queued' }
  }
  // On hold: they go in with Apply now once the library is put back.
  if (result.status === 'refused' && result.reason === 'write-unknown') {
    deps.onApplied(result)
    return { outcome: 'queued' }
  }
  if (result.status === 'refused') {
    for (const op of ops) deps.queue.drop(op.id)
    return { outcome: 'failed' }
  }
  if (result.status !== 'applied') return { outcome: 'nothing' }
  const own = new Set(ops.map((op) => op.id))
  const count = result.outcomes.filter((o) => o.applied && own.has(o.id)).length
  const mine = result.outcomes.filter((o) => own.has(o.id))
  const outcomes = result.outcomes.filter((o) => !own.has(o.id))
  const others: QueueApply = {
    ...result,
    tracks: new Set(
      outcomes.flatMap((o) => {
        const path = pathOf.get(o.id)
        return o.applied && !o.uncounted && path ? [path] : []
      }),
    ).size,
    notices: result.notices.filter((n) => !mine.some((o) => o.notices.includes(n))),
    outcomes,
  }
  if (outcomes.some((o) => o.applied) || others.notices.length > 0) deps.onApplied(others)
  const kept = mine.filter((o) => o.notices.some((n) => n.code === 'tags-changed')).length
  return landedOf(count, kept)
}
