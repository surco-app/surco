import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import log from 'electron-log/main'
import type { DjEditMain } from '../shared/djApi'
import type { RekordboxEditResult, RekordboxPlaylistEdit } from '../shared/types'
import { serialLibraryFlush } from './libraryTagSync'
import { applyEditOps } from './playlistEditApply'
import type { ContentFacts } from './rekordboxContentAdd'
import type { QueueApply, RekordboxQueue } from './rekordboxQueue'
import type { EditOp } from './rekordboxQueueOps'
import { surcoSeparatorFacts } from './surcoSeparator'
import { traktorStamps, traktorSubtreeStamps } from './traktorPlaylistModel'
import { readTraktor } from './worker'

const wantsSeparator = (edit: RekordboxPlaylistEdit): boolean =>
  edit.kind === 'insertSeparator' ||
  (edit.kind === 'create' && !!edit.tracks?.some((t) => t.separator))

// Surco's separator is made (ffmpeg, once) and read here, inside the serial flush so two
// edits never write its file at once; the NML edit that adds it to the collection stays
// synchronous. It is only made for a collection without a separator of its own. A failure
// costs the breaks, not the edit.
async function separatorFor(
  path: string,
  edit: RekordboxPlaylistEdit,
  make: () => Promise<ContentFacts | null>,
): Promise<ContentFacts | undefined> {
  if (!wantsSeparator(edit)) return undefined
  if (await readTraktor(path, '', 'ownSeparator', undefined).catch(() => true)) return undefined
  try {
    const facts = await make()
    if (facts) return facts
    log.warn("Traktor: Surco's separator could not be read, so it is left out")
  } catch (err) {
    log.warn(`Traktor: Surco's separator could not be made, so it is left out: ${String(err)}`)
  }
  return undefined
}

// The twin of the rekordbox edit for Traktor: the edit joins the Traktor queue, applies at once
// when Traktor is closed, and otherwise waits for it to close. The collection is the one
// the DJ confirmed in Settings; without one there is nothing to edit.
export function traktorEdit(host: {
  collection: () => string
  queue: Pick<RekordboxQueue, 'applyNew' | 'drop' | 'outcomeOf'>
  isRunning: () => Promise<boolean>
  onApplied?: (result: QueueApply) => void
  onWaiting?: () => void
  beginLoose?: (collectionPath: string) => void
  separator?: () => Promise<ContentFacts | null>
}): DjEditMain {
  return {
    hasSeparator: () => readTraktor(host.collection(), '', 'hasSeparator', undefined),
    save: (edit: RekordboxPlaylistEdit, label: string | undefined) =>
      serialLibraryFlush(async (): Promise<RekordboxEditResult> => {
        const path = host.collection()
        if (!path) return { applied: false, reason: 'unreadable' }
        const stamp =
          edit.kind === 'create' || edit.kind === 'delete'
            ? undefined
            : traktorStamps(readFileSync(path, 'utf8'))[edit.playlistId]
        // A delete takes everything below the node, so a change anywhere in it refuses it.
        const stamps =
          edit.kind === 'delete'
            ? traktorSubtreeStamps(readFileSync(path, 'utf8'), edit.playlistId)
            : edit.kind === 'create' || stamp === undefined
              ? {}
              : { [edit.playlistId]: stamp }
        const separator = await separatorFor(path, edit, host.separator ?? surcoSeparatorFacts)
        const op: EditOp = {
          id: randomUUID(),
          kind: 'edit',
          edit,
          stamps,
          ...(label ? { label } : {}),
          ...(separator ? { separator } : {}),
        }
        return (await applyEditOps(host, [op], path))[0]
      }),
  }
}
