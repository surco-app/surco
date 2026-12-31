import { movesWithTheDay, type SmartListRules } from '../shared/smartList'

// A pass only comes from a launch or a change. Left open for days with nothing to change, Surco
// would keep in the playlists what was recent on the first of them.
export function createDayWatch(deps: {
  now(): Date
  lists(): readonly SmartListRules[]
  sync(): void
}): () => void {
  let seen = deps.now().toDateString()
  return () => {
    const today = deps.now().toDateString()
    if (today === seen) return
    seen = today
    if (deps.lists().some(movesWithTheDay)) deps.sync()
  }
}
