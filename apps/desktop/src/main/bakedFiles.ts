import type { BakedDials } from '../shared/types'

// What each file of the list already carries, as its rows know it, for a backup of the file to
// say so whatever write takes it. A file no row knows anything about is not here: its backup
// says nothing, rather than that it carries none.
let files = new Map<string, BakedDials>()
const key = (path: string): string => path.normalize('NFC')

export function setBakedFiles(baked: Record<string, BakedDials>): void {
  files = new Map(Object.entries(baked).map(([path, dials]) => [key(path), dials]))
}

export function bakedInto(path: string): BakedDials | undefined {
  return files.get(key(path))
}
