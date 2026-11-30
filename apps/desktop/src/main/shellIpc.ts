import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { clipboard, ipcMain, shell } from 'electron'
import log from 'electron-log/main'
import { errorWithKey } from '../shared/errorKeys'
import type { LibraryHold, TrashHold } from '../shared/types'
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
// Calls made in the same turn of the event loop asked as one batch.
function togetherInOneLookup(
  lookup: (paths: string[]) => Promise<boolean[]>,
): (path: string) => Promise<boolean> {
  let batch: { paths: string[]; answers: Promise<boolean[]> } | null = null
  return (path) => {
    if (!batch) {
      const next: { paths: string[]; answers: Promise<boolean[]> } = {
        paths: [],
        answers: new Promise((resolve) => setImmediate(resolve)).then(() => {
          batch = null
          return lookup(next.paths)
        }),
      }
      batch = next
    }
    const at = batch.paths.push(path) - 1
    return batch.answers.then((answers) => answers[at] ?? false)
  }
}

export function registerShellIpc(
  mediaAccess: MediaAccess,
  usedByLibrary: (path: string, titles: string[]) => Promise<boolean>,
  libraryHolds: (path: string) => Promise<LibraryHold>,
  // Which of these files Apple Music plays, in one lookup for all of them.
  musicHolds: (paths: string[]) => Promise<boolean[]> = async (paths) => paths.map(() => false),
): void {
  // The trash of a selection sends one call per file at once: the calls that arrive together
  // share one Music lookup, a names dump read once rather than once per file.
  const musicPlays = togetherInOneLookup(musicHolds)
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
  // program lists stays, and so does one whose libraries cannot be read or that Apple Music
  // plays: trashed, the program would point at nothing. Asked here, whatever the renderer or
  // an earlier look believed about it.
  ipcMain.handle('shell:trash', async (_e, path: string, permanentConfirmed?: unknown) => {
    if (!mediaAccess.isAllowed(path)) throw errorWithKey('pathNotAllowed')
    const held = await libraryHolds(path).catch((): LibraryHold => 'unverified')
    if (held) return { where: 'kept', held }
    if (await musicPlays(path).catch(() => false)) return { where: 'kept', held: 'music' }
    return trashAsConfirmed(path, { permanentConfirmed: permanentConfirmed === true })
  })
  // What a trash or a clean-up would keep, asked once for the whole selection before it, so
  // the dialog counts only what goes. Music is asked once for the files no DJ program holds,
  // and never opened (musicMayHoldFile). Only a file Music is seen playing is kept: a closed
  // Music's saved library has titles and no locations, and by title alone a download sharing
  // the name of a track owned in another format could never be thrown away; a Music that
  // cannot answer is no reason either, the trash gives the file back.
  ipcMain.handle('shell:trashHolds', async (_e, paths: unknown): Promise<TrashHold[]> => {
    const asked = (Array.isArray(paths) ? paths : []).map((p) =>
      typeof p === 'string' && mediaAccess.isAllowed(p) ? p : undefined,
    )
    const dj = await Promise.all(
      asked.map((path) =>
        path === undefined ? false : libraryHolds(path).catch((): LibraryHold => 'unverified'),
      ),
    )
    const loose = asked.filter((p, i): p is string => p !== undefined && !dj[i])
    const music = await musicHolds(loose).catch(() => loose.map(() => false))
    const plays = new Set(loose.filter((_, i) => music[i]))
    return asked.map((path, i) => dj[i] || (path !== undefined && plays.has(path) && 'music'))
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
