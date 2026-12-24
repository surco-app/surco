import { randomUUID } from 'node:crypto'
import { copyFileSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { DJ_PROGRAMS, type DjProgram } from '../shared/djProgram'
import type { SmartLink, SmartList, SmartListRules } from '../shared/smartList'

export interface SmartListStore {
  all(): SmartList[]
  get(id: string): SmartList | undefined
  save(
    list: Omit<SmartList, 'links' | 'id'> & { id?: string; links?: SmartList['links'] },
  ): SmartList
  // A pass writes to the library it read, given here: the program may have switched to another
  // since, whose playlist ids are not the ones the pass saw.
  setLink(id: string, program: DjProgram, link: SmartLink, library?: string): void
  clearLink(id: string, program: DjProgram, library?: string): void
  // Whether the list has a link in this program to a library other than the one in use.
  linkedElsewhere(id: string, program: DjProgram): boolean
  // The library the program uses now, whose links the lists are handed out with.
  library(program: DjProgram): string
  // The name of the folder the list was placed in, read from the library it was chosen in.
  setPlaceName(id: string, name: string): void
  // Removing a list keeps every link it had: the sync deletes each playlist once its program
  // is on with that library, then unburies it.
  remove(id: string): SmartList | undefined
  buried(program: DjProgram): Buried[]
  unbury(listId: string, program: DjProgram, library?: string): void
}

// The lists linked to a playlist in a program let go of it: it is the DJ's from then on, and
// the lists make their own again once the program is synced.
export function unlinkPlaylist(
  store: Pick<SmartListStore, 'all' | 'clearLink'>,
  program: DjProgram,
  playlistId: string,
): void {
  for (const list of store.all()) {
    const link = list.links[program]
    if (link && 'playlistId' in link && link.playlistId === playlistId)
      store.clearLink(list.id, program)
  }
}

export interface Buried {
  listId: string
  name: string
  link: SmartLink
  // Kept to tell the list's playlist from one of the same name the DJ made since.
  rules?: SmartListRules
  // Where its create would have put it, to find what a create that left no outcome made.
  placeIn?: SmartList['placeIn']
}

interface Tombstone extends Buried {
  program: DjProgram
  library: string
}

type LibraryLinks = Partial<Record<DjProgram, Record<string, SmartLink>>>

interface StoredList extends Omit<SmartList, 'links'> {
  libraries: LibraryLinks
}

interface StoreFile {
  version: 1
  lists: StoredList[]
  tombstones: Tombstone[]
}

// A link saved before links named their library. It belongs to no library Surco can name, so
// the list goes through the same adoption as after a library switch.
const UNKNOWN_LIBRARY = '\u0000unknown'

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

function storedOf(raw: Record<string, unknown>): StoredList {
  const { links, libraries, ...rest } = raw
  const fromOld: LibraryLinks = {}
  if (!isObject(libraries) && isObject(links)) {
    for (const program of DJ_PROGRAMS) {
      const link = links[program]
      if (isObject(link)) fromOld[program] = { [UNKNOWN_LIBRARY]: link as SmartLink }
    }
  }
  return {
    ...(rest as unknown as Omit<SmartList, 'links'>),
    libraries: isObject(libraries) ? (libraries as LibraryLinks) : fromOld,
  }
}

// Engine DJ numbers its playlists per database and Serato and VirtualDJ name them, so an id
// means the list's playlist only in the library it was written to. libraryOf names the library
// each program uses now; the lists are handed out with that library's links only.
export function createSmartListStore(
  file: string,
  libraryOf: (program: DjProgram) => string = () => '',
): SmartListStore {
  // Why the last read gave nothing though the file is there: it could not be read (an antivirus
  // holding it), or it holds no JSON. Both read as an empty store, so a damaged file never
  // blocks the app, and neither is written over as if the store were empty.
  let held: unknown = null
  let corrupt = false
  const read = (): { lists: StoredList[]; tombstones: Tombstone[] } => {
    let text: string
    corrupt = false
    try {
      text = readFileSync(file, 'utf8')
      held = null
    } catch (error) {
      held = (error as NodeJS.ErrnoException).code === 'ENOENT' ? null : error
      return { lists: [], tombstones: [] }
    }
    try {
      const data = JSON.parse(text) as Record<string, unknown>
      return {
        lists: Array.isArray(data.lists)
          ? data.lists
              .filter(
                (l): l is Record<string, unknown> =>
                  isObject(l) && typeof l.id === 'string' && typeof l.name === 'string',
              )
              .map(storedOf)
          : [],
        tombstones: Array.isArray(data.tombstones)
          ? data.tombstones.filter(
              (t): t is Tombstone =>
                isObject(t) && typeof t.listId === 'string' && isObject(t.link),
            )
          : [],
      }
    } catch {
      corrupt = true
      return { lists: [], tombstones: [] }
    }
  }
  const load = (): StoredList[] => read().lists
  const write = (lists: StoredList[], kept?: Tombstone[]): void => {
    // The lists at hand came from a read that failed: written, they would replace every list
    // the file holds and leave their playlists in the programs with no list.
    if (held !== null) throw held
    const tombstones = kept ?? read().tombstones
    if (held !== null) throw held
    if (corrupt) copyFileSync(file, `${file}.unreadable`)
    const tmp = `${file}.tmp`
    writeFileSync(tmp, JSON.stringify({ version: 1, lists, tombstones } satisfies StoreFile))
    renameSync(tmp, file)
  }
  const isHere = (
    t: Tombstone,
    listId: string,
    program: DjProgram,
    library = libraryOf(program),
  ): boolean => t.listId === listId && t.program === program && t.library === library
  const shown = ({ libraries, ...list }: StoredList): SmartList => {
    const links: SmartList['links'] = {}
    for (const program of DJ_PROGRAMS) {
      const link = libraries[program]?.[libraryOf(program)]
      if (link) links[program] = link
    }
    return { ...list, links }
  }
  const withLink = (
    stored: StoredList,
    program: DjProgram,
    link: SmartLink | undefined,
    library = libraryOf(program),
  ): StoredList => {
    const { [library]: _old, ...others } = stored.libraries[program] ?? {}
    const here = link ? { ...others, [library]: link } : others
    return { ...stored, libraries: { ...stored.libraries, [program]: here } }
  }
  return {
    all: () => load().map(shown),
    get: (id) => {
      const found = load().find((l) => l.id === id)
      return found && shown(found)
    },
    save: ({ links, ...list }) => {
      const lists = load()
      const id = list.id ?? randomUUID()
      const previous = lists.find((l) => l.id === id)
      const place = list.placeIn
      const samePlace =
        place &&
        previous?.placeIn?.program === place.program &&
        previous.placeIn.parentId === place.parentId
          ? previous.placeIn
          : undefined
      let saved: StoredList = {
        ...list,
        ...(place && {
          placeIn: {
            program: place.program,
            parentId: place.parentId,
            // A place given with its library (a duplicate's) keeps it; the renderer never
            // sends one.
            library: samePlace?.library ?? place.library ?? libraryOf(place.program),
            ...((samePlace?.name ?? place.name) !== undefined && {
              name: samePlace?.name ?? place.name,
            }),
          },
        }),
        id,
        libraries: previous?.libraries ?? {},
      }
      if (links) {
        for (const program of DJ_PROGRAMS) saved = withLink(saved, program, links[program])
      }
      write(previous ? lists.map((l) => (l.id === id ? saved : l)) : [...lists, saved])
      return shown(saved)
    },
    setLink: (id, program, link, library) => {
      const lists = load()
      if (!lists.some((l) => l.id === id)) return
      write(lists.map((l) => (l.id === id ? withLink(l, program, link, library) : l)))
    },
    clearLink: (id, program, library = libraryOf(program)) => {
      const lists = load()
      if (!lists.some((l) => l.id === id && l.libraries[program]?.[library])) return
      write(lists.map((l) => (l.id === id ? withLink(l, program, undefined, library) : l)))
    },
    library: libraryOf,
    setPlaceName: (id, name) => {
      const lists = load()
      const found = lists.find((l) => l.id === id)
      if (!found?.placeIn || found.placeIn.name === name) return
      const placeIn = { ...found.placeIn, name }
      write(lists.map((l) => (l.id === id ? { ...l, placeIn } : l)))
    },
    linkedElsewhere: (id, program) => {
      const found = load().find((l) => l.id === id)
      return Object.keys(found?.libraries[program] ?? {}).some((lib) => lib !== libraryOf(program))
    },
    remove: (id) => {
      const { lists, tombstones } = read()
      const gone = lists.find((l) => l.id === id)
      if (!gone) return undefined
      const left = DJ_PROGRAMS.flatMap((program) =>
        Object.entries(gone.libraries[program] ?? {}).flatMap(([library, link]) =>
          !('playlistId' in link) && !('opId' in link)
            ? []
            : [
                {
                  listId: id,
                  name: gone.name,
                  rules: { match: gone.match, rules: gone.rules },
                  ...(gone.placeIn && { placeIn: gone.placeIn }),
                  program,
                  library,
                  link,
                },
              ],
        ),
      )
      write(
        lists.filter((l) => l.id !== id),
        [...tombstones.filter((t) => t.listId !== id), ...left],
      )
      return shown(gone)
    },
    buried: (program) =>
      read()
        .tombstones.filter((t) => isHere(t, t.listId, program))
        .map(({ listId, name, link, rules, placeIn }) => ({
          listId,
          name,
          link,
          rules,
          ...(placeIn && { placeIn }),
        })),
    unbury: (listId, program, library) => {
      const { lists, tombstones } = read()
      if (!tombstones.some((t) => isHere(t, listId, program, library))) return
      write(
        lists,
        tombstones.filter((t) => !isHere(t, listId, program, library)),
      )
    },
  }
}
