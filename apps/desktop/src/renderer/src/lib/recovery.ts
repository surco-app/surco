import type { TFunction } from 'i18next'
import type { DjProgram } from '../../../shared/djProgram'
import type { BrokenFile, Hold, LibraryStore, MovedTrack } from '../../../shared/recovery'
import { LIBRARY_NAME } from './reviewLibraries'

export interface Said {
  key: string
  values?: Record<string, string | number>
}

// A step is read a line at a time, and each path has one of its own.
export type StepLine = Said | { path: string }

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

const pathLines = (paths: string[]): StepLine[] => paths.map((path) => ({ path }))

const movedOut = (program: DjProgram, paths: string[]): StepLine[] => [
  { key: 'recovery.step.out' },
  ...pathLines(paths.flatMap((path) => withSides(program, path))),
]

// One kept under another name has to be given the one of the file it is of.
const renamed = ({ path, copies }: BrokenFile): boolean =>
  copies.some((copy) => copy.path && inFolder(copy.path)[1] !== inFolder(path)[1])

// What is there is always moved away before its copy goes in, so done to the letter none of it
// destroys anything. Once it failed more than once every copy is named with its time: which one is
// good depends on when the DJ put the library back, and only he knows.
function stepsFor(program: DjProgram, files: BrokenFile[], dated: boolean): StepLine[][] {
  const steps = new Map<string, BrokenFile[]>()
  for (const file of files) {
    const times = file.copies.map(({ path, at }) => `${at} ${path !== null}`)
    const id = [renamed(file) ? file.path : inFolder(file.path)[0], ...times].join('\n')
    steps.set(id, [...(steps.get(id) ?? []), file])
  }
  return [...steps.values()].map((of) => {
    const [file] = of
    return [
      ...movedOut(
        program,
        of.map(({ path }) => path),
      ),
      ...(file.copies.some((copy) => copy.path)
        ? [{ key: `recovery.step.${dated ? 'was' : 'put'}` }]
        : []),
      ...file.copies.flatMap((copy, i) => [
        ...(dated
          ? [{ key: `recovery.step.${copy.path ? 'before' : 'nothing'}`, values: { at: copy.at } }]
          : []),
        ...pathLines(of.flatMap(({ copies }) => copies[i].path ?? [])),
      ]),
      ...(renamed(file)
        ? [{ key: 'recovery.step.as', values: { file: inFolder(file.path)[1] } }]
        : []),
    ]
  })
}

// Where to look when nobody kept which copy is the one.
function unsureSteps(program: DjProgram, store: LibraryStore): StepLine[][] {
  if (store !== 'library') return [[{ key: `recovery.step.${store}` }]]
  if (program === 'serato') return [[{ key: 'recovery.step.serato' }]]
  const file = ONE_COPY[program] ?? ''
  return [[...movedOut(program, [file]), { key: 'recovery.step.replace', values: { file } }]]
}

// Done in the program once the steps are over, so it is not one of them: the text sends to the last.
// Each by the name the DJ knows it by, once.
function movedSince(program: DjProgram, moved: MovedTrack[]): StepLine[][] {
  const values = { program: LIBRARY_NAME[program] }
  const named = (key: string, of: MovedTrack[]): StepLine[][] =>
    of.length === 0
      ? []
      : [[{ key, values }, ...pathLines([...new Set(of.map(({ path }) => inFolder(path)[1]))])]]
  return [
    ...named(
      'recovery.step.newFile',
      moved.filter((t) => !t.inPlace),
    ),
    ...named(
      'recovery.step.cues',
      moved.filter((t) => t.inPlace),
    ),
  ]
}

// What to do once a write could be neither saved nor undone, of the parts that main says broke.
export function recoveryOf(
  program: DjProgram,
  { broke, waits, moved = [] }: Hold,
): { title: Said; intro: Said[]; steps: StepLine[][]; after: StepLine[][] } {
  const unknown = broke.some((b) => b.unknown)
  const times = broke.flatMap((b) => b.files.flatMap((f) => f.copies.map((c) => c.at)))
  const again = new Set(times).size > 1
  return {
    title: { key: 'recovery.title', values: { program: LIBRARY_NAME[program] } },
    intro: [
      { key: 'recovery.intro' },
      ...(waits ? [{ key: 'recovery.waiting' }] : []),
      { key: 'recovery.opened' },
      ...(again ? [{ key: 'recovery.again' }] : []),
      ...(unknown && program === 'virtualdj' ? [{ key: 'recovery.unsure' }] : []),
      ...(unknown ? [{ key: 'recovery.outdated' }] : []),
    ],
    steps: [
      ...broke.flatMap(({ store, files, unknown }) =>
        unknown && files.length === 0
          ? unsureSteps(program, store)
          : stepsFor(program, files, again),
      ),
      [{ key: `recovery.step.${waits ? 'finish' : 'finishDiscard'}` }],
    ],
    after: movedSince(program, moved),
  }
}

export const sayLine = (tr: TFunction, line: StepLine): string =>
  'path' in line ? line.path : tr(line.key, line.values)

// The whole of it, for who copies it or looks for it later in Activity.
export function recoveryText(tr: TFunction, program: DjProgram, hold: Hold): string {
  const { title, intro, steps, after } = recoveryOf(program, hold)
  const say = (line: StepLine): string => sayLine(tr, line)
  return [
    say(title),
    intro.map(say).join(' '),
    ...steps.map((step, i) => `${i + 1}. ${step.map(say).join('\n')}`),
    ...after.map((lines) => lines.map(say).join('\n')),
  ].join('\n')
}
