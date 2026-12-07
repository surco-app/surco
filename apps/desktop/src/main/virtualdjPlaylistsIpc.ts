import type { DjReadMain } from '../shared/djApi'
import { PROGRAM_CAN } from '../shared/djProgram'
import { isVirtualdjHome, type VirtualdjRoot } from './virtualdjLibrary'
import { readVirtualdj } from './worker'

export interface VirtualdjPlaylistsHost {
  roots: () => VirtualdjRoot[]
  allowMedia?: (paths: string[]) => void
  separatorFile?: () => string
}

export function virtualdjRead(host: VirtualdjPlaylistsHost): DjReadMain {
  return {
    available: () =>
      (process.platform !== 'win32' || PROGRAM_CAN.virtualdj.windows) &&
      host.roots().some(isVirtualdjHome),
    tree: () => readVirtualdj(host.roots(), 'tree', host.separatorFile?.()),
    recentCount: () => readVirtualdj(host.roots(), 'recentCount', host.separatorFile?.()),
    trackCount: () => readVirtualdj(host.roots(), 'trackCount', host.separatorFile?.()),
    // Update retags the copy the editor found in this collection, and main writes only
    // files it granted.
    collection: async () => {
      const rows = await readVirtualdj(host.roots(), 'collection', host.separatorFile?.())
      host.allowMedia?.(rows.flatMap((r) => (r.path ? [r.path] : [])))
      return rows
    },
    playlist: async (id: string) => {
      const entries = await readVirtualdj(host.roots(), 'playlist', {
        id,
        surco: host.separatorFile?.(),
      })
      host.allowMedia?.(entries.flatMap((e) => (e.path ? [e.path] : [])))
      return entries
    },
    membership: (paths: string[]) => readVirtualdj(host.roots(), 'membership', paths),
  }
}
