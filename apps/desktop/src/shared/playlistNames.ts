import type { DjProgram } from './djProgram'

export function validCrateName(name: string): boolean {
  return name.trim() !== '' && !name.includes('%%') && !name.includes('/')
}

const FORBIDDEN_IN_NAME = /[/:]/
const FORBIDDEN_IN_WINDOWS_NAME = /[/:\\*?"<>|]/
const hasControl = (name: string): boolean => [...name].some((c) => c.charCodeAt(0) < 32)

// A VirtualDJ list is a file of that name, so the name follows the platform's file names.
export function validVirtualdjListName(name: string, platform: string): boolean {
  if (name.trim() === '') return false
  if (platform !== 'win32') return !FORBIDDEN_IN_NAME.test(name)
  return !FORBIDDEN_IN_WINDOWS_NAME.test(name) && !hasControl(name)
}

// Engine DJ stores a playlist's path with ";" between the names.
export function validEngineListName(name: string): boolean {
  return name !== '' && !name.includes(';')
}

// Whether the program refuses a playlist of this name wherever it goes. A name taken by
// another playlist of the same folder is refused too, which only the program's tree can tell.
export function playlistNameRefused(program: DjProgram, name: string, platform: string): boolean {
  switch (program) {
    case 'serato':
      return !validCrateName(name)
    case 'virtualdj':
      return !validVirtualdjListName(name, platform)
    case 'engine':
      return !validEngineListName(name.trim())
    default:
      return name.trim() === ''
  }
}

// Whether a playlist of this name would be refused among these names of one folder, by the
// writer's own rule: Engine DJ compares the titles as stored, Serato the crate file names case
// folded, VirtualDJ the list file names in NFC case folded. rekordbox and Traktor take both.
export function playlistNameTaken(program: DjProgram, name: string, names: string[]): boolean {
  const fold = (n: string): string => n.normalize('NFC').toLowerCase()
  switch (program) {
    case 'engine':
      return names.includes(name)
    case 'serato':
      return names.some((n) => n.toLowerCase() === name.toLowerCase())
    case 'virtualdj':
      return names.some((n) => fold(n) === fold(name))
    default:
      return false
  }
}
