import { constants } from 'node:fs'
import { open } from 'node:fs/promises'
import { extname } from 'node:path'
import { CUE_FLOW_EXT, packOfLink } from '../shared/cueFlowPackage'

// A flow is a few KB of JSON; the cap keeps a renamed or hostile file from being read
// whole into memory and pushed across IPC.
export const CUE_FLOW_MAX_BYTES = 256 * 1024
// Links clicked again and again while the window loads would otherwise pile up in main;
// the renderer only needs the latest ones when it mounts.
export const CUE_FLOW_MAX_PENDING = 10

const APP_SCHEME = 'surcoapp://'

export interface CueFlowRouteDeps {
  window: () => { loading: boolean } | null
  ready: () => boolean
  createWindow: () => void
  send: (text: string) => void
  pending: string[]
}

// Linux gets no link: only Import file and dropping on the window. The Store's appx manifest
// declares the scheme, and a dev build would steal it from the installed app.
export const registersAppScheme = (env: {
  platform: NodeJS.Platform
  packaged: boolean
  windowsStore: boolean
}): boolean =>
  env.packaged && !env.windowsStore && (env.platform === 'darwin' || env.platform === 'win32')

export const isCueFlowPath = (path: string): boolean => extname(path).toLowerCase() === CUE_FLOW_EXT

// Windows hands a double-clicked .surcoflow and a clicked surcoapp:// link over as argv,
// laid out like the audio files filesFromArgv takes. surco:// is the internal media
// scheme and is never accepted from outside.
export function cueFlowArgs(
  argv: string[],
  exists: (path: string) => boolean,
): { files: string[]; links: string[] } {
  const args = argv.slice(1).filter((arg) => !arg.startsWith('-'))
  return {
    files: args.filter((arg) => isCueFlowPath(arg) && exists(arg)),
    links: args.filter((arg) => arg.toLowerCase().startsWith(APP_SCHEME)),
  }
}

// packOfLink takes only the surcoapp://flow/ host from a scheme URL. Anything else still
// goes on as empty text so the renderer tells the user it is not a flow instead of the
// click doing nothing.
export function textOfAppLink(link: string): string {
  return packOfLink(link) ?? ''
}

export function routeCueFlow(text: string, deps: CueFlowRouteDeps): void {
  const win = deps.window()
  if (win && !win.loading) {
    deps.send(text)
    return
  }
  deps.pending.push(text)
  if (deps.pending.length > CUE_FLOW_MAX_PENDING) {
    deps.pending.splice(0, deps.pending.length - CUE_FLOW_MAX_PENDING)
  }
  if (!win && deps.ready()) deps.createWindow()
}

// Opened without blocking so a FIFO cannot hang a thread waiting for a writer, and read
// at most one byte past the cap rather than trusting stat, which gives a device such as
// /dev/zero size 0 and misses a file that grows after the check.
export async function readCueFlowFile(path: string): Promise<string | null> {
  if (!isCueFlowPath(path)) return null
  try {
    const file = await open(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0))
    try {
      const buffer = Buffer.alloc(CUE_FLOW_MAX_BYTES + 1)
      let total = 0
      // A network volume can hand back a short read before the end of the file.
      while (total < buffer.length) {
        const { bytesRead } = await file.read(buffer, total, buffer.length - total, total)
        if (bytesRead === 0) break
        total += bytesRead
      }
      return total > CUE_FLOW_MAX_BYTES ? null : buffer.toString('utf8', 0, total)
    } finally {
      await file.close()
    }
  } catch {
    return null
  }
}
