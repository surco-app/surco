import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'

export const entries = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir).sort() : [])

// Every entry under a folder with its bytes, so a test can tell the tree is exactly as it was.
export function tree(root: string): Record<string, string> {
  const out: Record<string, string> = {}
  const walk = (at: string): void => {
    for (const name of readdirSync(at).sort()) {
      const full = join(at, name)
      const key = relative(root, full)
      if (lstatSync(full).isDirectory()) {
        out[`${key}/`] = ''
        walk(full)
      } else out[key] = readFileSync(full).toString('base64')
    }
  }
  walk(root)
  return out
}
