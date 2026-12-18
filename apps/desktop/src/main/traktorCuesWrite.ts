import { readFile, stat } from 'node:fs/promises'
import log from 'electron-log/main'
import type { RekordboxEditRefusal } from '../shared/types'
import type { VolumeNames } from './macVolumeName'
import type { BatchResult, OpOutcome, QueueOp } from './rekordboxQueueOps'
import type { SessionBackup } from './rekordboxSessionBackup'
import type { TraktorBatchPlan } from './traktorBatchPlan'
import { bootVolumeName, markNewerThanCollection, writeCollection } from './traktorNmlLibrary'
import { traktorMountsOf } from './traktorPlaylistEdit'
import { runTraktorBatchPlan } from './worker'

export interface TraktorCuesWriteDeps {
  ensureClosed: () => Promise<boolean>
  session: SessionBackup
  write?: typeof writeCollection
  bootVolume?: string
  // The volume names of the disks mounted at /Volumes/<mount>, every disk asked at once.
  volumeNames?: (mounts: string[]) => Promise<VolumeNames>
  now?: () => Date
  stillQueued?: (id: string) => boolean
}

const ATTEMPTS = 3

// The names of the disks a batch's paths are on, asked once for all of them.
export async function traktorDisksFor(
  ops: QueueOp[],
  volumeNames: TraktorCuesWriteDeps['volumeNames'],
): Promise<VolumeNames> {
  const mounts = traktorMountsOf(ops)
  return volumeNames && mounts.length > 0 ? volumeNames(mounts) : { names: {}, silent: [] }
}

const stampOf = (path: string): Promise<string | null> =>
  stat(path).then(
    (s) => `${s.mtimeMs}:${s.size}`,
    () => null,
  )

function refusalOf(reason: string): RekordboxEditRefusal {
  if (reason === 'traktor-running') return 'rekordbox-running'
  if (reason === 'backup-failed' || reason === 'unreadable') return reason
  return 'write-failed'
}

// Playlist edits and cue saves queued while Traktor was open go out together, in one
// write: the edits first, since they rewrite only <PLAYLISTS>, which sits after every
// ENTRY the cue saves then locate afresh.
export async function applyTraktorBatch(
  nmlPath: string,
  ops: QueueOp[],
  deps: TraktorCuesWriteDeps,
): Promise<BatchResult> {
  if (!nmlPath) return { ok: false, reason: 'unreadable' }
  const read = async (): Promise<string | null> =>
    readFile(nmlPath, 'utf8').catch((e) => {
      log.warn(`Traktor cues: cannot read ${nmlPath}: ${(e as Error).message}`)
      return null
    })
  const bootVolume = deps.bootVolume ?? bootVolumeName()
  const original = await read()
  if (original === null) return { ok: false, reason: 'unreadable' }
  const now = deps.now?.() ?? new Date()
  const disks = await traktorDisksFor(ops, deps.volumeNames)
  // An op taken out of the queue after the queue handed it over (an undo) is left out, both
  // before asking Traktor to close and again once it has.
  const plan = async (nml: string): Promise<TraktorBatchPlan> => {
    const kept = ops.filter((op) => !deps.stillQueued || deps.stillQueued(op.id))
    const planned = await runTraktorBatchPlan(nml, kept, bootVolume, now, disks)
    const keptIds = new Set(kept.map((op) => op.id))
    const cancelled = ops
      .filter((op) => !keptIds.has(op.id))
      .map((op): OpOutcome => ({ id: op.id, applied: false, reason: 'cancelled', notices: [] }))
    return { ...planned, outcomes: [...planned.outcomes, ...cancelled] }
  }
  const first = await plan(original)
  if (first.nml === original) return { ok: true, wrote: false, outcomes: first.outcomes }
  // Closing Traktor makes it save the collection on its way out, so what was read above
  // is out of date the moment it quits: the batch is worked out again on what it saved,
  // which is also what catches a set the DJ changed in Traktor meanwhile.
  if (!(await deps.ensureClosed())) return { ok: false, reason: 'cancelled' }
  // The batch is worked out on the collection thread, so a save can land between the read and
  // the rename: the stamp taken before the read is checked again right before the rename, and
  // a changed collection is read and worked out again, never overwritten.
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const stamp = await stampOf(nmlPath)
    const fresh = await read()
    if (fresh === null) return { ok: false, reason: 'unreadable' }
    const { nml, outcomes, added, warnings } = await plan(fresh)
    if (nml === fresh) return { ok: true, wrote: false, outcomes }
    const failure = await (deps.write ?? writeCollection)(
      nmlPath,
      nml,
      deps.session,
      async () => stamp !== null && (await stampOf(nmlPath)) === stamp,
    )
    if (failure === 'changed') continue
    if (failure) return { ok: false, reason: refusalOf(failure) }
    for (const warning of warnings) log.warn(warning)
    const carried = new Set(
      ops.flatMap((op) => (op.kind === 'track' && op.carried ? [op.path] : [])),
    )
    await markNewerThanCollection(
      nmlPath,
      added.filter((path) => !carried.has(path)),
    )
    return { ok: true, wrote: true, outcomes }
  }
  // Still changing under it: the ops stay queued under the reason the watch retries on. That
  // reason names the program being open, so the log says what really happened.
  log.warn(`Traktor collection kept changing while the batch was worked out ${ATTEMPTS} times`)
  return { ok: false, reason: 'rekordbox-running' }
}
