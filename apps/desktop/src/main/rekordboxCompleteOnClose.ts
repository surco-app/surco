import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3-multiple-ciphers'
import log from 'electron-log/main'
import type { CueFlow } from '../shared/cueFlows'
import { BEATS_PER_BAR, diffCues, findDrops, flowOutcome, isEmptyChange } from '../shared/cueRules'
import { CUE_SLOTS } from '../shared/cueSlots'
import { rekordboxShareDir } from './rekordboxArtwork'
import { readTrackCues } from './rekordboxCues'
import { withCollection } from './rekordboxPlaylistsIpc'
import type { RekordboxQueue } from './rekordboxQueue'
import type { CuesOp } from './rekordboxQueueOps'

type Db = InstanceType<typeof Database>

export function completableOps(
  db: Db,
  shareDir: string,
  flow: CueFlow,
  newId: () => string = randomUUID,
): CuesOp[] {
  const ids = (
    db
      .prepare(
        `SELECT ContentID FROM djmdCue WHERE coalesce(rb_local_deleted, 0) = 0
          GROUP BY ContentID HAVING sum(CASE WHEN Kind <> 0 THEN 1 ELSE 0 END) = 0`,
      )
      .all() as { ContentID: string }[]
  ).map((r) => String(r.ContentID))
  const info = db.prepare(
    `SELECT FolderPath, Title FROM djmdContent WHERE ID = ? AND coalesce(rb_local_deleted, 0) = 0`,
  )
  const newFlow = flow.rules.some((r) => r.inMusic || r.lastRun || r.pastFirstBar || r.keepsCue)
  const ops: CuesOp[] = []
  for (const contentId of ids) {
    const row = info.get(contentId) as { FolderPath: string; Title: string | null } | undefined
    if (!row) continue
    const read = readTrackCues(db, shareDir, contentId, { wave: false })
    if (!read?.analysed) continue
    // rekordbox leaves a CALL in the first bar of every track it analyses. The new flows place
    // cues that need no drop (a start, the outro, a cue after the first beat taken as a drop), so
    // that CALL alone would have them write to every analysed track of the library on close.
    const firstBarEnd = read.grid[BEATS_PER_BAR]?.ms ?? Number.POSITIVE_INFINITY
    if (newFlow && read.cues.every((c) => c.loop || c.ms < firstBarEnd)) continue
    const drops = findDrops(
      read.cues.filter((c) => !c.loop).map((c) => c.ms),
      [],
    )
    const outcomeOf = (rules: CueFlow['rules']) =>
      flowOutcome({
        existing: read.cues,
        drops,
        previousDrops: drops,
        beats: read.grid.map((b) => b.ms),
        strong: read.strong,
        phrases: read.phrases,
        soundFromMs: read.soundFromMs,
        soundToMs: read.soundToMs,
        flow: { ...flow, rules },
        slots: CUE_SLOTS.rekordbox,
      })
    const out = outcomeOf(flow.rules)
    if (out.status !== 'plan' || isEmptyChange(diffCues(read.cues, out.wanted))) continue
    // rekordbox leaves a CALL on the first beat of every track it analyses: a start cue alone
    // is no countdown to complete, and writing it would touch every analysed track on close.
    // The start comes along only with what the rest of the flow adds.
    if (flow.rules.some((r) => r.keepsCue)) {
      const rest = outcomeOf(flow.rules.filter((r) => !r.keepsCue))
      if (rest.status === 'plan' && isEmptyChange(diffCues(read.cues, rest.wanted))) continue
    }
    ops.push({
      id: newId(),
      kind: 'cues',
      contentId,
      path: row.FolderPath,
      label: row.Title || row.FolderPath,
      wanted: out.wanted,
      fingerprint: read.fingerprint,
    })
  }
  return ops
}

export async function completeOnClose(deps: {
  enabled: () => boolean
  collection: () => string
  flow: () => CueFlow
  queue: Pick<RekordboxQueue, 'enqueue' | 'cuesOp' | 'state'>
  newId?: () => string
  // The tracks the DJ holds unsaved cues for in Surco: writing under the draft would throw it
  // away, so they wait for a later close.
  unsaved?: () => ReadonlySet<string>
  // The tracks whose analysis is of another audio: a flow laid on its phrases is not this
  // file's.
  otherAudio?: (contentIds: string[]) => Promise<ReadonlySet<string>>
}): Promise<void> {
  if (!deps.enabled()) return
  const path = deps.collection()
  if (!path) return
  if (deps.queue.state().halted) return
  try {
    const found = withCollection(
      path,
      (db) => completableOps(db, rekordboxShareDir(path), deps.flow(), deps.newId),
      [],
    )
    if (found.length === 0) return
    const other = (await deps.otherAudio?.(found.map((op) => op.contentId))) ?? new Set<string>()
    if (deps.queue.state().halted) return
    const ops = found.filter(
      (op) =>
        !other.has(op.contentId) &&
        !deps.queue.cuesOp(op.contentId) &&
        !deps.unsaved?.().has(op.contentId),
    )
    if (ops.length > 0) deps.queue.enqueue(ops)
  } catch (err) {
    log.warn(`rekordbox complete on close skipped: ${String(err)}`)
  }
}
