import { type DjProgram, programsInOrder } from '../../../shared/djProgram'

export const LIBRARY_NAME: Record<DjProgram, string> = {
  rekordbox: 'rekordbox',
  engine: 'Engine DJ',
  traktor: 'Traktor',
  serato: 'Serato',
  virtualdj: 'VirtualDJ',
}

export const TAG_LIBRARIES = programsInOrder([
  'rekordbox',
  'engine',
  'traktor',
  'serato',
  'virtualdj',
]).map((library) => [library, LIBRARY_NAME[library]] as const)
