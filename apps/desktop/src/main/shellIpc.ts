import { existsSync, lstatSync } from 'node:fs'
import { access, mkdir, symlink } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { clipboard, ipcMain, shell, type WebContents } from 'electron'
import log from 'electron-log/main'
import type { LibraryProgram } from '../shared/djProgram'
import { errorWithKey } from '../shared/errorKeys'
import type { LabelSize } from '../shared/labelPrinters'
import type { LibraryHold, MusicEntryRef, TrashHold, TrashOutcome } from '../shared/types'
import { fileIdentity, isSameFile } from './inplace'
import { printLabelPages } from './labelPrinter'
import { libraryBackupRoot } from './libraryBackups'
import type { MediaAccess } from './mediaAccess'
import { currentBackupPolicy } from './originalKeeper'
import { trashAsConfirmed } from './recoverableTrash'
import { type RemovalStep, type RemoveEverywhereDeps, removeEverywhere } from './removeEverywhere'
import { isRegularFile, retireSuperseded } from './retireSuperseded'
import { volumeKeepsTrash } from './trashSupport'

// How long the trash waits on Music. A hung Music answers only when its Apple Event times out,
// minutes later, and the trash gives back a file Music turns out to play.
export const MUSIC_ANSWER_MS = 5_000

const REVEALED_BESIDE = [
  ['Serato', 'serato-backups'],
  ['VirtualDJ', 'virtualdj-backups'],
] as const

function lstatExists(path: string): boolean {
  try {
    lstatSync(path)
    return true
  } catch {
    return false
  }
}

function answeredInTime<T>(answer: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Apple Music did not answer in time')), ms)
  })
  return Promise.race([answer, late]).finally(() => clearTimeout(timer))
}

function musicRefOf(value: unknown): MusicEntryRef | undefined {
  const id = (value as { persistentId?: unknown } | null | undefined)?.persistentId
  return typeof id === 'string' && id !== '' ? { persistentId: id } : undefined
}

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
  // Which of these files Apple Music plays, in one lookup for all of them.
  musicHolds: (paths: string[]) => Promise<boolean[]> = async (paths) => paths.map(() => false),
  // Absent outside macOS, where no Music tab exists and every file takes the plain path. The
  // steps are built per call because the libraries ask the window that sent it to close
  // their program.
  removal?: {
    steps: (sender: WebContents) => Promise<Partial<Record<LibraryProgram, RemovalStep>>>
    checkMusic: RemoveEverywhereDeps['checkMusic']
    deleteMusic: RemoveEverywhereDeps['deleteMusic']
    serial: RemoveEverywhereDeps['serial']
  },
  // A list that still names the retired file has to go on with the one in its place.
  onRetired: (path: string) => void = () => {},
): void {
  // What keeps each file from the trash, asked for the whole selection at once: the DJ
  // libraries for every file, then Music once for the files no DJ program holds, so one names
  // dump serves them all. Only a file Music is seen playing is kept: a closed Music's saved
  // library has titles and no locations, and by title alone a download sharing the name of a
  // track owned in another format could never be thrown away; a Music that cannot answer, or
  // not in time, is no reason either, the trash gives the file back. Undefined stands for a
  // path the app never handed out, which nothing is asked about.
  const holdsOf = async (paths: (string | undefined)[]): Promise<TrashHold[]> => {
    const dj = await Promise.all(
      paths.map((path) =>
        path === undefined ? false : libraryHolds(path).catch((): LibraryHold => 'unverified'),
      ),
    )
    const loose = paths.filter((p, i): p is string => p !== undefined && !dj[i])
    const music =
      loose.length === 0
        ? []
        : await answeredInTime(musicHolds(loose), MUSIC_ANSWER_MS).catch(() =>
            loose.map(() => false),
          )
    const plays = new Set(loose.filter((_, i) => music[i]))
    return paths.map((path, i) => dj[i] || (path !== undefined && plays.has(path) && 'music'))
  }
  ipcMain.handle('shell:reveal', (_e, path: string) => {
    if (!mediaAccess.isAllowed(path)) return
    return shell.showItemInFolder(path)
  })
  ipcMain.handle('shell:open', (_e, path: string) => {
    if (!mediaAccess.isAllowed(path)) return errorWithKey('pathNotAllowed').message
    return shell.openPath(path)
  })
  // The whole selection to the OS Trash in one call, or to Surco's backups on a disk with
  // none. A hard delete only when the dialog told the user so and they confirmed it (see
  // trashAsConfirmed). A file a DJ program lists stays, and so does one whose libraries
  // cannot be read or that Apple Music plays: trashed, the program would point at nothing.
  // Asked here, whatever the renderer or an earlier look believed about it. Each file answers
  // apart, so the rest of the selection goes when one fails.
  ipcMain.handle('shell:trash', async (e, files: unknown): Promise<TrashOutcome[]> => {
    const asked = (Array.isArray(files) ? files : []).map((file) => ({
      path:
        typeof file?.path === 'string' && mediaAccess.isAllowed(file.path) ? file.path : undefined,
      permanentConfirmed: file?.permanentConfirmed === true,
      music: musicRefOf(file?.music),
    }))
    const trashOne = async (path: string, permanentConfirmed: boolean): Promise<TrashOutcome> => {
      try {
        return await trashAsConfirmed(path, { permanentConfirmed })
      } catch (err) {
        log.warn('Trash failed', path, err instanceof Error ? err.message : String(err))
        const missing = await access(path).then(
          () => false,
          (e: NodeJS.ErrnoException) => e.code === 'ENOENT',
        )
        return { where: 'failed', ...(missing && { missing }) }
      }
    }
    const results: TrashOutcome[] = asked.map(() => ({ where: 'failed' }))
    // A path sent twice, once with its Music entry, goes through Music in every copy: the
    // plain copy would otherwise trash the file while its entry is still alive.
    const musicOf = new Map<string, MusicEntryRef>()
    if (removal)
      for (const { path, music } of asked)
        if (path !== undefined && music !== undefined && !musicOf.has(path))
          musicOf.set(path, music)
    const throughMusic = (item: (typeof asked)[number]) =>
      item.path !== undefined && musicOf.has(item.path)
    let steps: Awaited<ReturnType<NonNullable<typeof removal>['steps']>> | undefined
    if (removal && musicOf.size > 0) {
      try {
        steps = await removal.steps(e.sender)
      } catch (err) {
        log.warn('Library removal steps failed', err instanceof Error ? err.message : String(err))
      }
    }
    const plain = asked.flatMap((item, index) => (throughMusic(item) ? [] : [index]))
    const holds = await holdsOf(plain.map((index) => asked[index].path))
    await Promise.all(
      plain.map(async (index, at) => {
        const { path, permanentConfirmed } = asked[index]
        const held = holds[at]
        if (path === undefined) return
        results[index] = held ? { where: 'kept', held } : await trashOne(path, permanentConfirmed)
      }),
    )
    const routed = asked.flatMap((item, index) => (throughMusic(item) ? [index] : []))
    if (removal && steps && routed.length > 0) {
      const outcomes = await removeEverywhere(
        routed.map((index) => ({
          path: asked[index].path as string,
          permanentConfirmed: asked[index].permanentConfirmed,
          music: musicOf.get(asked[index].path as string) as MusicEntryRef,
        })),
        {
          libraries: steps,
          checkMusic: removal.checkMusic,
          deleteMusic: removal.deleteMusic,
          holds: (paths) => holdsOf(paths),
          trash: trashOne,
          serial: removal.serial,
          warn: (message, error) =>
            log.warn(message, error instanceof Error ? error.message : String(error)),
        },
      )
      for (const [at, index] of routed.entries()) results[index] = outcomes[at]
    }
    return results
  })
  // What a trash or a clean-up would keep, asked once for the whole selection before it, so
  // the dialog counts only what goes.
  ipcMain.handle(
    'shell:trashHolds',
    (_e, paths: unknown): Promise<TrashHold[]> =>
      holdsOf(
        (Array.isArray(paths) ? paths : []).map((p) =>
          typeof p === 'string' && mediaAccess.isAllowed(p) ? p : undefined,
        ),
      ),
  )
  // The file a format change superseded, once its check came back ok: no dialog asks first,
  // so it goes only when no DJ library uses it, recoverably unless «Nunca» on a disk with no
  // Trash, where the user chose to delete it for good.
  ipcMain.handle('shell:retireSuperseded', async (_e, path: string, titles?: unknown) => {
    if (!mediaAccess.isAllowed(path)) throw errorWithKey('pathNotAllowed')
    const names = Array.isArray(titles) ? titles.filter((t) => typeof t === 'string') : []
    const answer = await retireSuperseded(path, {
      usedByLibrary: (file) => usedByLibrary(file, names),
      exists: existsSync,
      isRegularFile,
      keepsTrash: volumeKeepsTrash,
      policy: currentBackupPolicy,
      trash: (file, permanentConfirmed) => trashAsConfirmed(file, { permanentConfirmed }),
    })
    if (answer === 'retired') onRetired(path)
    return answer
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
  // Whether a copy is still the file Surco wrote there, under the same allowlist.
  ipcMain.handle('files:identity', (_e, path: string) =>
    mediaAccess.isAllowed(path) ? fileIdentity(path) : undefined,
  )
  ipcMain.handle('label:printPages', (_e, images: string[], size: LabelSize) =>
    printLabelPages(images, size),
  )
  ipcMain.handle('clipboard:write', (_e, text: string) => clipboard.writeText(text))
  // The log path is resolved here (not sent by the renderer) so this can't be
  // used to reveal arbitrary files.
  ipcMain.handle('log:reveal', () => shell.showItemInFolder(log.transports.file.getFile().path))
  // Serato and VirtualDJ keep their copies in folders of their own beside this one: a link to
  // each, a junction on Windows where a symlink needs an administrator, so a DJ recovering
  // by hand finds every program's copies in the folder the button opens.
  ipcMain.handle('backups:reveal', async () => {
    const root = libraryBackupRoot()
    await mkdir(root, { recursive: true })
    for (const [name, folder] of REVEALED_BESIDE) {
      const target = join(dirname(root), folder)
      const link = join(root, name)
      try {
        if (existsSync(target) && !lstatExists(link)) await symlink(target, link, 'junction')
      } catch (err) {
        log.warn(`backups: linking ${folder} failed: ${String(err)}`)
      }
    }
    return shell.openPath(root)
  })
}
