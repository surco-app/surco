import { existsSync } from 'node:fs'
import { diskOfPath } from './macDrive'

export type FileAnswer = 'there' | 'missing' | 'unsure'

// The files a disk was found not to have, remembered while the same disks stay mounted: a write
// looks for a library on every disk, and asking a sleeping one that has none froze the window.
// Only what is missing is remembered. disks tells one set of mounted disks from another, and
// undefined when it cannot, which trusts nothing.
export function createMissingFiles(disks: () => string | undefined) {
  const missing = new Set<string>()
  let of: string | undefined
  const current = (): string | undefined => {
    const now = disks()
    if (now === undefined || now !== of) missing.clear()
    of = now
    return now
  }
  return {
    // What was found missing on these disks, or on all of them.
    forget: (on?: readonly string[]): void => {
      for (const file of missing) if (!on || on.includes(diskOfPath(file))) missing.delete(file)
    },
    // Taken before asking, since a disk mounted meanwhile may bear the name of the one asked.
    noting: () => {
      const asked = current()
      return (file: string, answer: FileAnswer): void => {
        if (asked === undefined || current() !== asked) return
        if (answer === 'missing') missing.add(file)
        else missing.delete(file)
      }
    },
    exists: (file: string, ask: (path: string) => boolean = existsSync): boolean => {
      current()
      return !missing.has(file) && ask(file)
    },
  }
}
