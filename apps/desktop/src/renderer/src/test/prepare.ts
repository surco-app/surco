import type { Api } from '../../../preload/api'
import {
  type PreparedLists,
  withoutPrepared,
  withPrepared,
  withRestored,
} from '../../../shared/prepare'

// A prepare store in memory, ruled by the same functions as the real one.
export function fakePrepare(
  initial: PreparedLists = {},
): Api['prepare'] & { lists: () => PreparedLists } {
  const held: PreparedLists = { ...initial }
  const listeners = new Set<() => void>()
  const told = () => {
    for (const listener of listeners) listener()
  }
  return {
    lists: () => held,
    list: async () => ({ ...held }),
    add: async (program, tracks) => {
      const { list, added } = withPrepared(held[program] ?? [], tracks)
      held[program] = list
      if (added.length > 0) told()
      return added
    },
    remove: async (program, tracks) => {
      const { list, removed } = withoutPrepared(held[program] ?? [], tracks)
      held[program] = list
      if (removed.length > 0) told()
      return removed
    },
    restore: async (program, placed) => {
      const before = held[program] ?? []
      held[program] = withRestored(before, placed)
      if (held[program].length > before.length) told()
      return true
    },
    onChanged: (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
  }
}
