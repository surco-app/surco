import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { clipboard, ipcMain, shell } from 'electron'
import log from 'electron-log/main'
import { errorWithKey } from '../shared/errorKeys'
import type { LibraryHold } from '../shared/types'
import { isSameFile } from './inplace'
import { libraryBackupRoot } from './libraryBackups'
import type { MediaAccess } from './mediaAccess'
import { currentBackupPolicy } from './originalKeeper'
import { trashAsConfirmed } from './recoverableTrash'
import { isRegularFile, retireSuperseded } from './retireSuperseded'
import { volumeKeepsTrash } from './trashSupport'

// The OS pass-throughs (reveal/open/trash + plain clipboard text), split out of
// index.ts's registerIpc by domain. shell:open/trash/reveal take a
// renderer-supplied path straight into an OS call — a compromised renderer could
// otherwise trash or launch any file the OS user can touch, not just a track this
// app actually knows about. mediaAccess already tracks every path the app has
// handed the renderer as a real track or conversion output (see mediaAccess.ts),
// so it doubles as the allowlist here.
export function registerShellIpc(
  mediaAccess: MediaAccess,
  usedByLibrary: (path: string, titles: string[]) => Promise<boolean>,
  libraryHolds: (path: string) => Promise<LibraryHold>,
): void {
  ipcMain.handle('shell:reveal', (_e, path: string) => {
    if (!mediaAccess.isAllowed(path)) return
    return shell.showItemInFolder(path)
  })
  ipcMain.handle('shell:open', (_e, path: string) => {
    if (!mediaAccess.isAllowed(path)) return errorWithKey('pathNotAllowed').message
    return shell.openPath(path)
  })
  // To the OS Trash, or to Surco's backups on a disk with none. A hard delete only when
  // the dialog told the user so and they confirmed it (see trashAsConfirmed). A file a DJ
  // program lists stays, and so does one whose libraries cannot be read: trashed, the
  // program would point at nothing. Asked here, whatever the renderer believed about it.
  ipcMain.handle('shell:trash', async (_e, path: string, permanentConfirmed?: unknown) => {
    if (!mediaAccess.isAllowed(path)) throw errorWithKey('pathNotAllowed')
    const held = await libraryHolds(path).catch((): LibraryHold => 'unverified')
    if (held) return { where: 'kept', held }
    return trashAsConfirmed(path, { permanentConfirmed: permanentConfirmed === true })
  })
  // The file a format change superseded, once its check came back ok: no dialog asks first,
  // so it goes only when no DJ library uses it, recoverably unless «Nunca» on a disk with no
  // Trash, where the user chose to delete it for good.
  ipcMain.handle('shell:retireSuperseded', async (_e, path: string, titles?: unknown) => {
    if (!mediaAccess.isAllowed(path)) throw errorWithKey('pathNotAllowed')
    const names = Array.isArray(titles) ? titles.filter((t) => typeof t === 'string') : []
    return retireSuperseded(path, {
      usedByLibrary: (file) => usedByLibrary(file, names),
      exists: existsSync,
      isRegularFile,
      keepsTrash: volumeKeepsTrash,
      policy: currentBackupPolicy,
      trash: (file, permanentConfirmed) => trashAsConfirmed(file, { permanentConfirmed }),
    })
  })
  // Whether a delete of this file can be described as recoverable. Asked of the
  // filesystem, not guessed from the path: /Volumes/Macintosh HD is the local disk while
  // /Volumes/Public is a NAS, and only the volume itself can tell them apart. Same
  // allowlist as the trash above, since it answers a question about a specific file.
  ipcMain.handle('shell:keepsTrash', (_e, path: string) => {
    if (!mediaAccess.isAllowed(path)) return false
    return volumeKeepsTrash(path)
  })
  // Whether the open file is the library copy under another path, as through a symlinked
  // folder: by the path text it reads as a separate copy, and Update or Replace would act on
  // the very file. Same allowlist, since the answer is a stat of a specific file.
  ipcMain.handle('files:sameFile', (_e, a: string, b: string) => {
    if (!mediaAccess.isAllowed(a)) return false
    return isSameFile(a, b)
  })
  ipcMain.handle('clipboard:write', (_e, text: string) => clipboard.writeText(text))
  // The log path is resolved here (not sent by the renderer) so this can't be
  // used to reveal arbitrary files.
  ipcMain.handle('log:reveal', () => shell.showItemInFolder(log.transports.file.getFile().path))
  ipcMain.handle('backups:reveal', async () => {
    const root = libraryBackupRoot()
    await mkdir(root, { recursive: true })
    return shell.openPath(root)
  })
}
