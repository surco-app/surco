import { posix, win32 } from 'node:path'
import type { BakenEnv } from './bakenPath'

const NAMES: Partial<Record<NodeJS.Platform, string>> = {
  darwin: 'surco-rec',
  win32: 'surco-rec.exe',
}

// surco-rec ships beside the app archive, like baken and for the same reason.
export function recorderPath(env: BakenEnv): string | null {
  const name = NAMES[env.platform]
  if (!name) return null
  const { join } = env.platform === 'win32' ? win32 : posix
  const dir = env.packaged ? join(env.resourcesPath, 'rec') : join(env.appPath, 'resources', 'rec')
  const file = join(dir, name)
  return env.exists(file) ? file : null
}
