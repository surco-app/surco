import { randomUUID } from 'node:crypto'
import type { DjEditMain } from '../shared/djApi'
import type { RekordboxEditResult, RekordboxPlaylistEdit } from '../shared/types'
import { serialLibraryFlush } from './libraryTagSync'
import { applyEditOps } from './playlistEditApply'
import type { ContentFacts } from './rekordboxContentAdd'
import type { QueueApply, RekordboxQueue } from './rekordboxQueue'
import type { EditOp } from './rekordboxQueueOps'
import { surcoSeparatorFacts, surcoSeparatorFor } from './surcoSeparator'
import type { VirtualdjRoot } from './virtualdjLibrary'
import { badVirtualdjName, virtualdjEditFiles } from './virtualdjListsWrite'

export function virtualdjEdit(host: {
  roots: () => VirtualdjRoot[]
  queue: Pick<RekordboxQueue, 'applyNew' | 'drop' | 'outcomeOf'>
  isRunning: () => Promise<boolean>
  onApplied?: (result: QueueApply) => void
  onWaiting?: () => void
  separator?: () => Promise<ContentFacts | null>
}): DjEditMain {
  return {
    save: (edit: RekordboxPlaylistEdit, label: string | undefined) =>
      serialLibraryFlush(async (): Promise<RekordboxEditResult> => {
        const roots = host.roots()
        if (badVirtualdjName(edit, roots)) return { applied: false, reason: 'bad-name' }
        // A break always takes Surco's file: a DJ's own blank file is recognised when a list is
        // read, but not looked up for writing.
        const separator = await surcoSeparatorFor(
          edit,
          async () => false,
          host.separator ?? surcoSeparatorFacts,
          'VirtualDJ',
        )
        const op: EditOp = {
          id: randomUUID(),
          kind: 'edit',
          edit,
          stamps: {},
          files: virtualdjEditFiles(edit, roots),
          ...(label ? { label } : {}),
          ...(separator ? { separator } : {}),
        }
        return (await applyEditOps(host, [op]))[0]
      }),
  }
}
