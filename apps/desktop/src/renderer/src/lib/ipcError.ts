import { errorKeyOf } from '../../../shared/errorKeys'

// Re-exported so every renderer surface reaches for one module when it has a
// main-process error in hand, rather than importing the key helper from shared and the
// prefix peeling from here.
export { type ErrorKey, errorKeyOf } from '../../../shared/errorKeys'

// Electron prefixes any error thrown by an ipcMain.handle handler with
// "Error invoking remote method '<channel>': Error: " before it reaches the renderer.
// That plumbing detail means nothing to the user and pushes the real message out of a
// row's visible width, so every surface that shows a main-process error peels it first.
export function cleanIpcError(message: string): string {
  return message.replace(/^Error invoking remote method '[^']*': (?:Error: )?/, '')
}

// Whether a failure is Windows refusing to replace a file another program holds open
// (see main/renameRetry.ts, which stamps the marker after its retries run out). The
// IPC hop drops the error's `code` and every custom property, so this marker in the
// message text is all that reaches the renderer — matched here so the row can name
// the real cause instead of showing "EPERM: operation not permitted" to a DJ.
export function isFileInUseMessage(message: string): boolean {
  return message.includes('SURCO_FILE_IN_USE')
}

const NETWORK_FAILURE =
  /fetch failed|ENOTFOUND|ECONNREFUSED|ECONNRESET|EAI_AGAIN|ERR_INTERNET_DISCONNECTED|ERR_NETWORK|aborted due to timeout|TimeoutError/

const KNOWN_FAILURES: [RegExp, string][] = [
  [/EROFS|read-only file system/i, 'errors.readOnlyDisk'],
  [/ENOSPC|no space left on device/i, 'errors.diskFull'],
  [/EACCES|permission denied/i, 'errors.noPermission'],
  [/EPERM|operation not permitted|EBUSY|resource busy/i, 'errors.fileLocked'],
  [
    /invalid data found when processing input|header not found|could not find codec parameters/i,
    'errors.audioDamaged',
  ],
]

// The same for a failure told in two parts: why, when it is one a DJ can do something about, and
// always what the system said.
export function reasonOf(
  e: unknown,
  translate: (key: string) => string,
): { why?: string; detail?: string } {
  const raw = e instanceof Error ? cleanIpcError(e.message) : ''
  const said = mainErrorMessage(e, translate, '')
  return { ...(said !== raw && { why: said }), ...(raw && { detail: raw }) }
}

// One way to turn a rejected IPC call into something worth showing: peel the plumbing,
// name a dropped connection (even inside a stamped "unavailable" detail), translate a key
// the main process stamped, and otherwise keep the raw text — ffmpeg's own stderr says
// more in a bug report than a generic sentence would. `fallback` covers a rejection with
// nothing readable in it at all.
export function mainErrorMessage(
  e: unknown,
  translate: (key: string) => string,
  fallback: string,
): string {
  const raw = e instanceof Error ? cleanIpcError(e.message) : ''
  if (!raw) return fallback
  if (NETWORK_FAILURE.test(raw)) return translate('errors.offline')
  const key = errorKeyOf(raw)
  if (key) return translate(`errors.${key}`)
  const known = KNOWN_FAILURES.find(([pattern]) => pattern.test(raw))
  return known ? translate(known[1]) : raw
}
