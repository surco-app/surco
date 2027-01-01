import type { TFunction } from 'i18next'
import type { DjProgram } from '../../../shared/djProgram'
import {
  type BrokenFile,
  type BrokenStore,
  type LibraryStore,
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

const inFolder = (path: string): [folder: string, name: string] => {
  const at = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  return [path.slice(0, at), path.slice(at + 1)]
}

// Each path goes on a line of its own, and done to the letter none of it destroys anything: Finder
// puts a folder in the place of another of its name, so only MyLists goes whole, and the one there
// is moved away first.
function stepsFor(files: BrokenFile[]): Said[] {
  const out = files.filter(({ copy }) => copy === null)
  const copies = files.flatMap(({ path, copy, folder }) =>
    copy && !folder ? [{ path, copy }] : [],
  )
  const steps = (out.length > 0 ? [out] : []).map(
    (gone): Said => ({
      key: 'recovery.step.out',
      values: { paths: gone.map(({ path }) => path).join('\n') },
    }),
  )
  const places = new Map<string, { path: string; copy: string }[]>()
  for (const file of copies) {
    const [folder, name] = inFolder(file.path)
    // One kept under another name cannot be copied over the file it is of.
    const place = inFolder(file.copy)[1] === name ? folder : file.path
    places.set(place, [...(places.get(place) ?? []), file])
  }
  for (const [place, of] of places)
    steps.push(
      of.length === 1
        ? { key: 'recovery.step.file', values: { to: of[0].path, from: of[0].copy } }
        : {
            key: 'recovery.step.files',
            values: { to: place, from: of.map(({ copy }) => copy).join('\n') },
          },
    )
  for (const { path, copy, folder } of files)
    if (folder && copy)
      steps.push({ key: 'recovery.step.folder', values: { to: path, from: copy } })
  return steps
}

// Where to look when nobody kept which copy is the one.
function unsureSteps(program: DjProgram, store: LibraryStore): Said[] {
  if (store !== 'library') return [{ key: `recovery.step.${store}` }]
  if (program === 'serato') return [{ key: 'recovery.step.serato' }]
  return [
    // SQLite would play what is left in them over the copy.
    ...(program === 'rekordbox'
      ? [{ key: 'recovery.step.out', values: { paths: 'master.db-wal\nmaster.db-shm' } }]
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
    broke.length > 0
      ? broke
      : storesOf(program).map((store) => ({ store, files: [], unknown: true }))
  const unsure = parts.some(({ unknown }) => unknown) && program === 'virtualdj'
  return {
    title: { key: 'recovery.title', values: { program: LIBRARY_NAME[program] } },
    intro: [
      { key: 'recovery.intro' },
      { key: 'recovery.opened' },
      ...(unsure ? [{ key: 'recovery.unsure' }] : []),
    ],
    steps: [
      ...parts.flatMap(({ store, files, unknown }) =>
        unknown ? unsureSteps(program, store) : stepsFor(files),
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
