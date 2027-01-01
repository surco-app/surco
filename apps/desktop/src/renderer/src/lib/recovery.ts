import type { TFunction } from 'i18next'
import type { DjProgram } from '../../../shared/djProgram'
import {
  type BrokenStore,
  type LibraryStore,
  type RecoveryStep,
  storesOf,
} from '../../../shared/recovery'
import { LIBRARY_NAME } from './reviewLibraries'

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

function said(step: RecoveryStep): Said {
  if (step.do === 'aside')
    return { key: 'recovery.step.aside', values: { one: step.paths[0], other: step.paths[1] } }
  if (step.do === 'remove')
    return { key: 'recovery.step.remove', values: { paths: step.paths.join(', ') } }
  return { key: `recovery.step.${step.do}`, values: { from: step.from, to: step.to } }
}

// Where to look when nobody kept which copy is the one.
function unsureSteps(program: DjProgram, store: LibraryStore): Said[] {
  if (store !== 'library') return [{ key: `recovery.step.${store}` }]
  if (program === 'serato') return [{ key: 'recovery.step.serato' }]
  return [
    // SQLite would play what is left in them over the copy.
    ...(program === 'rekordbox'
      ? [{ key: 'recovery.step.aside', values: { one: 'master.db-wal', other: 'master.db-shm' } }]
      : []),
    { key: 'recovery.step.replace', values: { file: ONE_COPY[program] ?? '' } },
  ]
}

// What to do once a write could be neither saved nor undone, of the parts that main says broke.
export function recoveryOf(
  program: DjProgram,
  broke: BrokenStore[],
): { title: Said; intro: Said[]; steps: Said[] } {
  const parts: BrokenStore[] =
    broke.length > 0 ? broke : storesOf(program).map((store) => ({ store, steps: [] }))
  const unsure = parts.some(({ steps }) => steps.length === 0) && program === 'virtualdj'
  return {
    title: { key: 'recovery.title', values: { program: LIBRARY_NAME[program] } },
    intro: [
      { key: 'recovery.intro' },
      { key: 'recovery.opened' },
      ...(unsure ? [{ key: 'recovery.unsure' }] : []),
    ],
    steps: [
      ...parts.flatMap(({ store, steps }) =>
        steps.length > 0 ? steps.map(said) : unsureSteps(program, store),
      ),
      { key: program in ONE_COPY ? 'recovery.step.finishReplaces' : 'recovery.step.finish' },
    ],
  }
}

// The whole of it, for who copies it or looks for it later in Activity.
export function recoveryText(tr: TFunction, program: DjProgram, broke: BrokenStore[]): string {
  const { title, intro, steps } = recoveryOf(program, broke)
  const say = ({ key, values }: Said): string => tr(key, values)
  return [
    say(title),
    intro.map(say).join(' '),
    ...steps.map((step, i) => `${i + 1}. ${say(step)}`),
  ].join('\n')
}
