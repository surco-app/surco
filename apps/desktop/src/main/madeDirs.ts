import { mkdirSync, rmdirSync } from 'node:fs'
import { dirname } from 'node:path'

// Makes dir and notes in made every folder that was not there, so a write that does not land
// can take them away: Serato and VirtualDJ show a library folder they find on a drive even
// when it holds nothing.
export function makeDir(dir: string, made: string[]): void {
  const first = mkdirSync(dir, { recursive: true })
  if (first === undefined) return
  for (let at = dir; ; at = dirname(at)) {
    made.push(at)
    if (at === first) return
  }
}

// Only empty folders go: one that holds anything was not left empty by this write alone.
export function removeMadeDirs(made: string[]): void {
  for (const dir of [...made].sort((a, b) => b.length - a.length))
    try {
      rmdirSync(dir)
    } catch {}
}
