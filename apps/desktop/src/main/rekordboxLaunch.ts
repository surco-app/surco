import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import log from 'electron-log/main'

type Run = (command: string, args: string[]) => Promise<unknown>

// Only ever called from the IPC handler behind the "Open rekordbox" button: Surco never
// opens rekordbox by itself, because it is the DJ's working tool and a window popping up
// mid-set is not ours to cause.
//
// By name rather than bundle identifier: rekordbox 6 and 7 share com.pioneerdj.rekordboxdj,
// so the identifier cannot say which one to open, while the bundle name is plain
// "rekordbox" and LaunchServices resolves it to the installed app.
//
// Windows answers false without running anything: there is no measurement of where
// rekordbox lives there, and guessing a path would launch whatever happens to sit in it.
export async function launchRekordbox(
  run: Run = promisify(execFile),
  platform: NodeJS.Platform = process.platform,
): Promise<boolean> {
  if (platform === 'win32') return false
  try {
    await run('open', ['-a', 'rekordbox'])
    return true
  } catch (error) {
    log.warn(`rekordbox could not be opened: ${String(error)}`)
    return false
  }
}
