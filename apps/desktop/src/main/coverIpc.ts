import { copyFile, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { app, dialog, ipcMain, type NativeImage, nativeImage } from 'electron'
import type { CoverExportJob } from '../shared/types'
import { clipboardHasImage, readClipboardImage, writeClipboardImage } from './clipboardImage'
import type { CoverSource } from './cover'
import { prepareProcessedCover } from './cover'
import { downloadCover, resolveDraggedCover } from './coverDownload'
import { coverThumbPathOf } from './coverThumbs'
import type { MenuT } from './i18n'
import type { MediaAccess } from './mediaAccess'
import { getSettings } from './settings'
import type { TmpManifest } from './tmpManifest'

// A single flat file name (the cover-export .jpg): slashes are illegal characters here
// and become dashes. Deliberately different from inplace.ts's sanitizeOutputName, where
// "/" is a real subfolder separator the file-name template supports — collapsing the two
// would either break subfolders there or let a "/" escape the save dialog's folder here.
function sanitizeFilename(name: string): string {
  return name
    .replace(/[/\\:*?"<>|]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
}

// Dragging a track row out needs an icon the instant the gesture starts: startDrag
// rejects an empty icon and can't await one mid-drag. The track's own art makes the
// drag legible, but only when it's at hand as a data: URL — createFromDataURL is
// synchronous, unlike fetching a Discogs http cover, which would have to await. A
// track with no usable cover falls back to the app icon, loaded once.
const TRACK_DRAG_ICON_POINTS = 48
function dragIconOf(image: NativeImage): NativeImage {
  const pixels = TRACK_DRAG_ICON_POINTS * 2
  return nativeImage.createFromBuffer(image.resize({ width: pixels, height: pixels }).toPNG(), {
    scaleFactor: 2,
  })
}
let trackDragIconCache: NativeImage | null = null
function genericDragIcon(): NativeImage {
  if (!trackDragIconCache)
    trackDragIconCache = dragIconOf(
      nativeImage.createFromPath(join(app.getAppPath(), 'build', 'icon.png')),
    )
  return trackDragIconCache
}
function trackDragIcon(coverUrl?: string): NativeImage {
  const stored = coverUrl ? coverThumbPathOf(coverUrl) : null
  const cover = stored
    ? nativeImage.createFromPath(stored)
    : coverUrl?.startsWith('data:')
      ? nativeImage.createFromDataURL(coverUrl)
      : null
  if (cover && !cover.isEmpty()) return dragIconOf(cover)
  return genericDragIcon()
}

// The artwork leaving and entering the app (saved, dragged, copied, pasted, dropped from a
// browser) and a track row dragged out.
export function registerCoverIpc(deps: {
  mediaAccess: MediaAccess
  tmp: TmpManifest
  menuT: () => MenuT
}): void {
  // Saves the artwork the way it gets embedded — run through the same resize/square
  // pipeline — so what the user exports matches what lands in the output file.
  ipcMain.handle('cover:export', async (_e, job: CoverExportJob) => {
    const settings = getSettings()
    const prepared = await prepareProcessedCover(job, {
      maxSize: settings.coverMaxSize,
      square: settings.coverSquare,
      upscale: settings.coverUpscale,
    })
    if (!prepared) return null
    try {
      const { canceled, filePath } = await dialog.showSaveDialog({
        title: deps.menuT()('dialogExportCover'),
        defaultPath: `${sanitizeFilename(job.name)}.jpg`,
        filters: [{ name: 'JPEG', extensions: ['jpg'] }],
      })
      if (canceled || !filePath) return null
      await copyFile(prepared.path, filePath)
      return filePath
    } finally {
      await prepared.cleanup()
    }
  })

  // startDrag must hand the OS a file that already exists, and it can't run after
  // an await inside dragstart, so the renderer prepares the processed cover ahead
  // of the gesture and hands back its path. Deleting it here would race the
  // in-flight drag that copies from it, so it rides the tmp manifest instead: the
  // next launch sweeps it (Windows never purges %TEMP% on its own). Allowed in
  // mediaAccess because cover:drag validates the path it gets back against it.
  ipcMain.handle('cover:prepareDrag', async (_e, src: CoverSource) => {
    const settings = getSettings()
    const prepared = await prepareProcessedCover(src, {
      maxSize: settings.coverMaxSize,
      square: settings.coverSquare,
      upscale: settings.coverUpscale,
    })
    if (prepared) {
      deps.tmp.track(prepared.path)
      deps.mediaAccess.allow(prepared.path)
    }
    return prepared?.path ?? null
  })

  // An image dragged from a browser carries no file — only candidate URLs (the <img>'s
  // own src, plus the link it sat inside, which is often a page, not a picture). Try each
  // in turn and keep the first that downloads as a real image, handing the renderer a
  // local path (so convert/drag/export need no second network trip) plus a data-URL
  // preview built from those same bytes. The preview must be a data URL because the
  // renderer CSP only allows img-src from self/data/blob/Discogs — a raw remote URL would
  // render as a broken thumbnail. Null when nothing resolves to an image, so the drop is
  // a clean no-op instead of a red ffmpeg error on undecodable bytes.
  ipcMain.handle('cover:resolveDragged', (_e, urls: string[]) =>
    resolveDraggedCover(urls, async (url) => {
      const path = await downloadCover(url)
      return { path, bytes: await readFile(path) }
    }),
  )

  // Same allowlist the shell:* channels apply: a drag hands the OS a file path, so
  // only paths this app itself produced (prepareDrag's covers) may ride it.
  ipcMain.on('cover:drag', (e, path: string) => {
    if (!deps.mediaAccess.isAllowed(path)) return
    e.sender.startDrag({
      file: path,
      icon: nativeImage.createFromPath(path).resize({ width: 128, height: 128 }),
    })
  })

  // The dragged source file already exists on disk, so unlike a cover it needs no
  // prepare pass — hand the OS the untouched path so a row can be dropped straight
  // onto Spek (or any app) to inspect the original track.
  ipcMain.on('track:drag', (e, { paths, coverUrl }: { paths: string[]; coverUrl?: string }) => {
    // Every draggable row is a track the app handed the renderer, so an unknown path
    // here can only be a forged message — refuse the whole drag like shell:* refuses.
    if (paths.length === 0 || !paths.every((p) => deps.mediaAccess.isAllowed(p))) return
    // `files` carries the whole selection; `file` is the (required) single-item field
    // Electron ignores once `files` is set. One icon represents the whole drag.
    e.sender.startDrag({ file: paths[0], files: paths, icon: trackDragIcon(coverUrl) })
  })

  // Copy the artwork to the system clipboard so it can be pasted onto another track
  // (or into another app). The source is resolved and processed exactly like an
  // export/drag, then handed to the clipboard as an image; the temp file is removed
  // once the clipboard has its own copy of the bytes.
  ipcMain.handle('cover:copyImage', async (_e, src: CoverSource) => {
    const settings = getSettings()
    const prepared = await prepareProcessedCover(src, {
      maxSize: settings.coverMaxSize,
      square: settings.coverSquare,
      upscale: settings.coverUpscale,
    })
    if (!prepared) return false
    try {
      const img = nativeImage.createFromPath(prepared.path)
      if (img.isEmpty()) return false
      await writeClipboardImage(img.toPNG())
      return true
    } finally {
      await prepared.cleanup()
    }
  })

  // Paste a clipboard image as a cover: write it to a temp PNG and hand back the path
  // (for the embed) plus a data URL (for the preview), mirroring a picked file. Null
  // when the clipboard holds no image, so the renderer leaves the artwork alone.
  ipcMain.handle('cover:pasteImage', async () => {
    const bytes = await readClipboardImage()
    if (!bytes) return null
    const img = nativeImage.createFromBuffer(bytes)
    if (img.isEmpty()) return null
    const dir = await mkdtemp(join(tmpdir(), 'surco-paste-'))
    const coverPath = join(dir, 'cover.png')
    await writeFile(coverPath, img.toPNG())
    return { coverPath, coverUrl: img.toDataURL() }
  })

  // Lets the cover well show its paste affordance only when there's an image to paste.
  ipcMain.handle('clipboard:hasImage', () => clipboardHasImage())
}
