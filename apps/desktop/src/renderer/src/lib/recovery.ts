import type { TFunction } from 'i18next'
import type { DjProgram } from '../../../shared/djProgram'
import type { BrokenFile, Hold, LibraryStore } from '../../../shared/recovery'
import { LIBRARY_NAME } from './reviewLibraries'

interface Said {
  key: string
  values?: Record<string, string | number>
}

interface Shown {
  path: string
  first: BrokenFile['copies'][number]
  later?: BrokenFile['copies'][number]
}

// The file each keeps one copy of.
const ONE_COPY: Partial<Record<DjProgram, string>> = {
  rekordbox: 'master.db',
  traktor: 'collection.nml',
  engine: 'm.db',
}

const inFolder = (path: string): [folder: string, name: string] => {
  const at = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  return [path.slice(0, at), path.slice(at + 1)]
}

// SQLite would play what is left in them over the copy. They come and go with whoever opens the
// collection, so they are named though they are not there now.
const withSides = (program: DjProgram, path: string): string[] =>
  program === 'rekordbox' && path.endsWith('.db') ? [path, `${path}-wal`, `${path}-shm`] : [path]

// Each path goes on a line of its own. What is there is always moved away before its copy goes in,
// so done to the letter none of it destroys anything.
function stepsFor(program: DjProgram, files: BrokenFile[]): Said[] {
  const steps = new Map<string, { key: string; to: string; of: Shown[] }>()
  for (const { path, copies } of files) {
    const first = copies[0]
    const later = copies.filter((copy) => copy !== first && copy.path !== null).at(-1)
    const key = first.path === null ? (later ? 'againNew' : 'out') : later ? 'again' : 'files'
    const [folder, name] = inFolder(path)
    // One kept under another name has to be given the one of the file it is of.
    const named = [first, later].every((copy) => !copy?.path || inFolder(copy.path)[1] === name)
    const to = key === 'out' ? '' : named ? folder : path
    const id = [key, to, ...(later ? [first.at, later.at] : [])].join('\n')
    const step = steps.get(id) ?? { key, to, of: [] }
    step.of.push({ path, first, later })
    steps.set(id, step)
  }
  return [...steps.values()].map(({ key, to, of }) => ({
    key: `recovery.step.${key}`,
    values: {
      paths: of.flatMap(({ path }) => withSides(program, path)).join('\n'),
      to,
      from: of.map(({ first }) => first.path).join('\n'),
      first: of[0].first.at,
      later: of.map(({ later }) => later?.path).join('\n'),
      last: of[0].later?.at ?? 0,
    },
  }))
}

// Where to look when nobody kept which copy is the one.
function unsureSteps(program: DjProgram, store: LibraryStore): Said[] {
  if (store !== 'library') return [{ key: `recovery.step.${store}` }]
  if (program === 'serato') return [{ key: 'recovery.step.serato' }]
  const file = ONE_COPY[program] ?? ''
  return [
    {
      key: 'recovery.step.replace',
      values: { file, paths: withSides(program, file).join('\n') },
    },
  ]
}

// What to do once a write could be neither saved nor undone, of the parts that main says broke.
export function recoveryOf(
  program: DjProgram,
  { broke, waits }: Hold,
): { title: Said; intro: Said[]; steps: Said[] } {
  const unknown = broke.some((b) => b.unknown)
  // Something broke twice, and what is already back may have broken only the first time.
  const again = new Set(broke.flatMap((b) => b.files.flatMap((f) => f.copies.map((c) => c.at))))
  return {
    title: { key: 'recovery.title', values: { program: LIBRARY_NAME[program] } },
    intro: [
      { key: 'recovery.intro' },
      ...(waits ? [{ key: 'recovery.waiting' }] : []),
      { key: 'recovery.opened' },
      ...(again.size > 1 ? [{ key: 'recovery.again' }] : []),
      ...(unknown && program === 'virtualdj' ? [{ key: 'recovery.unsure' }] : []),
      ...(unknown ? [{ key: 'recovery.outdated' }] : []),
    ],
    steps: [
      ...broke.flatMap(({ store, files, unknown }) =>
        unknown && files.length === 0 ? unsureSteps(program, store) : stepsFor(program, files),
      ),
      { key: `recovery.step.${waits ? 'finish' : 'finishDiscard'}` },
    ],
  }
}

// The whole of it, for who copies it or looks for it later in Activity.
export function recoveryText(tr: TFunction, program: DjProgram, hold: Hold): string {
  const { title, intro, steps } = recoveryOf(program, hold)
  const say = ({ key, values }: Said): string => tr(key, values)
  return [
    say(title),
    intro.map(say).join(' '),
    ...steps.map((step, i) => `${i + 1}. ${say(step)}`),
  ].join('\n')
}
