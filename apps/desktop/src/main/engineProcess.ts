import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import log from 'electron-log/main'
import { waitForExit } from './programExit'

const run = promisify(execFile)

// The public beta is another program on Windows (its process introduces itself as "Engine DJ
// Beta") working on the same library, so every image that starts with the name counts.
const WINDOWS_IMAGES = 'IMAGENAME eq Engine DJ*'

// Whether the Engine DJ app is running. Engine loads its database once at launch and
// never re-reads the file, and its SQLite connection runs in rollback-journal mode —
// so no on-disk artifact reliably says "in use" while it idles. The process itself is
// the signal: writing m.db under a live Engine loses whichever side saves last.
// On the Mac the binary is named "Engine DJ" (pgrep -x matches it exactly).
export async function isEngineDjRunning(): Promise<boolean> {
  try {
    if (process.platform === 'win32') {
      const { stdout } = await run('tasklist', ['/FI', WINDOWS_IMAGES, '/NH'])
      // A line of the listing starts with the image name; a message that merely names
      // Engine DJ (one quoting the filter back) is no process.
      return /^Engine DJ/im.test(stdout)
    }
    await run('pgrep', ['-x', 'Engine DJ'])
    return true
  } catch (err) {
    // Only pgrep's documented "nothing matched" (exit status 1) is a real answer of
    // "closed". Any other failure means the question went unanswered, which must not read
    // as permission to write: a skipped write is reported, a lost library is not.
    if (process.platform !== 'win32' && (err as { code?: unknown })?.code === 1) return false
    logUnanswered(err)
    return true
  }
}

// Unanswered reads as running, and all the DJ sees is "Engine DJ is open": the log is the
// only place that can say the check itself failed, and how. Once per distinct failure,
// since the queue asks every 5 s while it waits.
let lastUnanswered = ''

function logUnanswered(err: unknown): void {
  const { message, code, stderr } = err as { message?: string; code?: unknown; stderr?: string }
  const said = `${message ?? String(err)} (code ${String(code)}) ${stderr ?? ''}`.trim()
  if (said === lastUnanswered) return
  lastUnanswered = said
  log.warn(`Engine DJ process check unanswered, read as running: ${said}`)
}

// Asks Engine DJ to quit the polite way — the AppleScript quit event (a windowed
// taskkill on Windows) is the same as the user pressing ⌘Q, so Engine saves and closes
// its database cleanly. Then waits for the process to actually disappear: writing the
// library while Engine is mid-shutdown would be the exact race the guard exists for.
// Returns whether Engine is gone; a quit refused (unsaved dialog, hang) reports false.
export async function quitEngineDj(): Promise<boolean> {
  try {
    if (process.platform === 'win32') {
      await run('taskkill', ['/FI', WINDOWS_IMAGES])
    } else {
      await run('osascript', ['-e', 'tell application "Engine DJ" to quit'])
    }
  } catch {
    // The quit event failing outright (app already gone, tool missing) resolves by
    // whatever the poll below observes.
  }
  return waitForExit(isEngineDjRunning)
}
