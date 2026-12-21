import { randomUUID } from 'node:crypto'
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import type { DjProgram } from '../shared/djProgram'
import type { SmartLink, SmartList } from '../shared/smartList'

export interface SmartListStore {
  all(): SmartList[]
  get(id: string): SmartList | undefined
  save(
    list: Omit<SmartList, 'links' | 'id'> & { id?: string; links?: SmartList['links'] },
  ): SmartList
  setLink(id: string, program: DjProgram, link: SmartLink): void
  clearLink(id: string, program: DjProgram): void
  remove(id: string): SmartList | undefined
}

interface StoreFile {
  version: 1
  lists: SmartList[]
}

export function createSmartListStore(file: string): SmartListStore {
  const load = (): SmartList[] => {
    try {
      const data = JSON.parse(readFileSync(file, 'utf8')) as Partial<StoreFile>
      return Array.isArray(data.lists)
        ? data.lists.filter(
            (l): l is SmartList =>
              typeof l === 'object' &&
              l !== null &&
              typeof l.id === 'string' &&
              typeof l.name === 'string',
          )
        : []
    } catch {
      return []
    }
  }
  const write = (lists: SmartList[]): void => {
    const tmp = `${file}.tmp`
    writeFileSync(tmp, JSON.stringify({ version: 1, lists } satisfies StoreFile))
    renameSync(tmp, file)
  }
  return {
    all: load,
    get: (id) => load().find((l) => l.id === id),
    save: (list) => {
      const lists = load()
      const id = list.id ?? randomUUID()
      const previous = lists.find((l) => l.id === id)
      const saved: SmartList = { ...list, id, links: list.links ?? previous?.links ?? {} }
      write(previous ? lists.map((l) => (l.id === id ? saved : l)) : [...lists, saved])
      return saved
    },
    setLink: (id, program, link) => {
      const lists = load()
      if (!lists.some((l) => l.id === id)) return
      write(lists.map((l) => (l.id === id ? { ...l, links: { ...l.links, [program]: link } } : l)))
    },
    clearLink: (id, program) => {
      const lists = load()
      if (!lists.some((l) => l.id === id && l.links[program])) return
      write(
        lists.map((l) => {
          if (l.id !== id) return l
          const { [program]: _gone, ...links } = l.links
          return { ...l, links }
        }),
      )
    },
    remove: (id) => {
      const lists = load()
      const gone = lists.find((l) => l.id === id)
      if (gone) write(lists.filter((l) => l.id !== id))
      return gone
    },
  }
}
