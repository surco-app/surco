import type { TFunction } from 'i18next'
import type { DjProgram } from '../../../shared/djProgram'
import { LIBRARY_NAME } from './reviewLibraries'

// What the change was about. VirtualDJ keeps its lists apart from its database.
export type RecoveryAbout = 'lists' | 'library'

interface Said {
  key: string
  values?: Record<string, string>
}

// Kept in one copy, which the next write takes the place of.
const ONE_COPY: Partial<Record<DjProgram, string>> = {
  rekordbox: 'master.db',
  traktor: 'collection.nml',
  engine: 'm.db',
}

function copiesStep(program: DjProgram, about: RecoveryAbout): Said {
  if (program === 'serato') return { key: 'recovery.step.serato' }
  return {
    key: 'recovery.step.virtualdj',
    values:
      about === 'lists'
        ? { file: 'MyLists', folder: 'virtualdj-backups/lists' }
        : { file: 'database.xml', folder: 'virtualdj-backups' },
  }
}

// What to do once a write could be neither saved nor undone.
export function recoveryOf(
  program: DjProgram,
  about: RecoveryAbout,
): { title: Said; intro: Said[]; steps: Said[] } {
  const file = ONE_COPY[program]
  return {
    title: { key: 'recovery.title', values: { program: LIBRARY_NAME[program] } },
    intro: [{ key: 'recovery.intro' }, { key: 'recovery.opened' }],
    steps: file
      ? [
          // SQLite would play what is left in them over the copy.
          ...(program === 'rekordbox' ? [{ key: 'recovery.step.aside' }] : []),
          { key: 'recovery.step.replace', values: { file } },
          { key: 'recovery.step.finishReplaces' },
        ]
      : [copiesStep(program, about), { key: 'recovery.step.finish' }],
  }
}

// The whole of it, for who copies it or looks for it later in Activity.
export function recoveryText(tr: TFunction, program: DjProgram, about: RecoveryAbout): string {
  const { title, intro, steps } = recoveryOf(program, about)
  const said = ({ key, values }: Said): string => tr(key, values)
  return [
    said(title),
    intro.map(said).join(' '),
    ...steps.map((step, i) => `${i + 1}. ${said(step)}`),
  ].join('\n')
}
