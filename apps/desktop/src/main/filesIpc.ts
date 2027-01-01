import { basename } from 'node:path'
import { BrowserWindow, dialog, ipcMain } from 'electron'
import { activity } from './activity'
import { analysisLimiter } from './analysisLimiter'
import { measureVinylProfile } from './audioAnalysis'
import { expandPaths } from './expand'
import type { FileSignatures } from './fileSignatures'
import type { MenuT } from './i18n'
import type { MediaAccess } from './mediaAccess'
import { onWatchedFilesChanged } from './watchedFiles'
import { dirRoots, FolderWatcher } from './watcher'

interface FilesDeps {
  mediaAccess: MediaAccess
  fileSignatures: Pick<FileSignatures, 'changed' | 'knows'>
  isReserved: (path: string) => boolean
  menuT: () => MenuT
}

// One folder watcher per window: it re-scans the folders a crate was loaded from and tells
// that window's renderer the folder's current audio list, which the renderer diffs to
// surface "N new tracks". Lazily created on the first folder load and torn down with the
// window so a closed crate stops holding OS watches.
const folderWatchers = new WeakMap<BrowserWindow, FolderWatcher>()

function watcherFor(win: BrowserWindow, deps: FilesDeps): FolderWatcher {
  let watcher = folderWatchers.get(win)
  if (!watcher) {
    watcher = new FolderWatcher((root, files) => {
      if (win.isDestroyed()) return
      // Grant the new tracks media access before announcing them, or the surco:// handler
      // would 403 a play on a watched track — it'd appear in the list and player but stay mute.
      onWatchedFilesChanged(
        deps.mediaAccess,
        deps.isReserved,
        (r, f) => win.webContents.send('folders:changed', r, f),
        root,
        files,
      )
    })
    folderWatchers.set(win, watcher)
    win.on('closed', () => watcher?.close())
  }
  return watcher
}

export function registerFilesIpc(deps: FilesDeps): void {
  ipcMain.handle('dialog:pickFiles', async () => {
    // macOS lets one dialog select both files and folders; Windows and Linux force a
    // directory-only picker the moment 'openDirectory' is present, so only mac gets it.
    // The renderer expands whatever comes back, so a picked folder imports like a dropped one.
    const properties: Array<'openFile' | 'openDirectory' | 'multiSelections'> =
      process.platform === 'darwin'
        ? ['openFile', 'openDirectory', 'multiSelections']
        : ['openFile', 'multiSelections']
    const { canceled, filePaths } = await dialog.showOpenDialog({
      title: deps.menuT()('dialogPickTracks'),
      properties,
      filters: [
        {
          name: 'Audio',
          extensions: [
            'wav',
            'flac',
            'aif',
            'aiff',
            'mp3',
            'm4a',
            'mp4',
            'aac',
            'ogg',
            'oga',
            'opus',
          ],
        },
      ],
    })
    if (canceled) return []
    deps.mediaAccess.allowAll(filePaths)
    return filePaths
  })

  // Asked right before a conversion: a row read under a remembered date may show tags the
  // file no longer has, and those must be read again before anything is written.
  ipcMain.handle('files:sourceChanged', (_e, path: string) =>
    deps.mediaAccess.isAllowed(path) ? deps.fileSignatures.changed(path) : false,
  )
  // A track to compare the count of a vinyl label with.
  ipcMain.handle('vinyl:profile', async (_e, path: string) => {
    if (!deps.mediaAccess.isAllowed(path)) throw new Error(`not allowed: ${path}`)
    return activity.track(
      'analyze',
      'activity.probeGrid',
      () => analysisLimiter.run(() => measureVinylProfile(path), 'high'),
      { group: path, groupLabel: basename(path) },
    )
  })
  ipcMain.handle('files:expand', async (e, paths: string[], reportNotAudio = false) => {
    // One feed row per drop/pick: the folder walk is the import's visible unit of work
    // (per-file tag reads flow through the analyze rows already).
    // Each batch the walk finds is granted access and pushed to the renderer right away,
    // so rows appear while the rest of a slow (network) tree is still being walked. The
    // grant must ride the batch, not the final result: a row the renderer shows before
    // the walk ends still needs its file readable to load tags and play.
    const streamBatch = (batch: string[]): void => {
      deps.mediaAccess.allowAll(batch)
      if (!e.sender.isDestroyed()) e.sender.send('files:expanded', batch)
    }
    let notAudio = 0
    const expanded = await activity.track(
      'import',
      'activity.import',
      () => expandPaths(paths, streamBatch, () => notAudio++, deps.fileSignatures.knows),
      {
        summary: (files) => ({
          detailKey: 'activity.trackCount',
          detailParams: { count: files.length },
        }),
      },
    )
    deps.mediaAccess.allowAll(expanded)
    if (reportNotAudio && notAudio > 0 && !e.sender.isDestroyed())
      e.sender.send('files:notAudio', notAudio)
    // Watch the folders the user dropped or picked so tracks copied in later surface as
    // "N new tracks"; a single dropped file has no folder to grow, so dirRoots drops it.
    const win = BrowserWindow.fromWebContents(e.sender)
    if (win) {
      const roots = await dirRoots(paths, deps.fileSignatures.knows)
      if (roots.length) watcherFor(win, deps).watch(roots)
    }
    return expanded
  })

  // The renderer calls this when the crate is cleared so a torn-down library stops
  // auto-detecting. The instance stays in the map and is reused by the next folder
  // load — close() drops its watches and timers, and watch() reopens it (see
  // watcher.ts), so the next crate starts from a clean slate on the same object.
  ipcMain.handle('folders:unwatch', (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    if (win) folderWatchers.get(win)?.close()
  })
}
