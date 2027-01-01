import { existsSync } from 'node:fs'
import { dirname } from 'node:path'
import type { RecoveryStep } from '../shared/recovery'

// What a write may have left that was not there before it, for the DJ to delete. Of a folder that
// does not answer, as on a disk that went away, nobody knows yet.
export function removeLeftovers(paths: Iterable<string>): RecoveryStep[] {
  const left = [...new Set(paths)].filter((path) => existsSync(path) || !existsSync(dirname(path)))
  return left.length > 0 ? [{ do: 'remove', paths: left }] : []
}
