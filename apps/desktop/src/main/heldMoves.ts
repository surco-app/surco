import type { QueuedRepoint } from './rekordboxQueue'

// What the library has at a path: the size its row keeps, or only lists that name the file.
export interface LibraryRow {
  row: boolean
  bytes: number | null
}

export interface MoveDeps<R> {
  // Where a move leaves its file, spelled as the `from` of the next one.
  endOf: (move: R) => string
  // Two moves of one track, the second from where the first ends, as a single one.
  join: (earlier: R, later: R) => R
  shifts: (move: R) => boolean
  // Its rows keep only the name of a file, so there is nothing to write on one that ends where it was.
  namesOnly?: true
  // Its write can be left neither saved nor undone, and the size in its rows is what tells then.
  looksFirst?: true
  // The same move with its cues left where they are.
  still: (move: R) => R
  holds: (collection: string, paths: string[]) => Promise<(LibraryRow | undefined)[]>
}

// Left on a move the library took, or may have taken, while it was on hold. The steps can take the
// library back to before it, so it waits on, with the sizes that tell whether it is there.
export interface MoveMark {
  was?: number | null
  is: number | null
  // The library was left unknown by this very move, or it cannot be told where it is.
  unsure?: true
}

export interface MovePlan<R> {
  steps: R[]
  // What the library lacks of the chain. More than one when its lists and its rows are not at the
  // same step: each copy goes back on its own.
  moves: R[]
  // Whether what goes in was missing for sure. One asked for again just in case writes nothing new.
  counts: boolean
  unsure: boolean
  // The library is where the chain ends.
  there: boolean
  was?: number | null
}

const joined = <R>(steps: R[], deps: MoveDeps<R>): R => steps.reduce((a, b) => deps.join(a, b))

const pathsOf = <R extends QueuedRepoint>(steps: R[], deps: MoveDeps<R>): string[] => [
  steps[0].from,
  ...steps.map((s) => deps.endOf(s)),
]

// The moves of each track in order. One that starts again from an earlier file takes the place of
// those after it, as the library would only follow it from there.
export function chainsOf<R extends QueuedRepoint>(list: R[], deps: MoveDeps<R>): R[][] {
  const chains: R[][] = []
  for (const move of list) {
    const chain = chains.findLast((c) => pathsOf(c, deps).includes(move.from))
    if (!chain) chains.push([move])
    else chain.splice(pathsOf(chain, deps).lastIndexOf(move.from), chain.length, move)
  }
  return chains
}

export const isIn = (steps: QueuedRepoint[]): boolean => {
  const mark = steps.at(-1)?.held
  return mark !== undefined && !mark.unsure
}

// The one move that takes a track from its first file to its last.
export const wholeMove = joined

function planOf<R extends QueuedRepoint>(
  steps: R[],
  rows: ReadonlyMap<string, LibraryRow | undefined>,
  deps: MoveDeps<R>,
): MovePlan<R> {
  const paths = pathsOf(steps, deps)
  const last = paths[steps.length]
  const reached = steps.filter((s) => s.held).length
  const reachable = paths.slice(0, reached + 1)
  const sizes = [steps[0].held?.was, ...steps.map((s) => s.held?.is)]
  const first = rows.get(paths[0])
  const plan: MovePlan<R> = {
    steps,
    moves: [],
    counts: false,
    unsure: false,
    there: false,
    ...(first?.row && { was: first.bytes }),
  }
  // Never asked for: its writer says whether the library has it.
  if (reached === 0) return { ...plan, moves: [joined(steps, deps)], counts: true }
  const from = (at: number, moves: R[]): R => ({ ...joined(moves, deps), from: paths[at] })
  const at = reachable.findLastIndex((path) => rows.get(path)?.row)
  if (at !== -1) {
    const bytes = rows.get(paths[at])?.bytes
    const same = reachable.flatMap((path, i) => (path === paths[at] ? [i] : []))
    const exact = same.filter((i) => typeof bytes === 'number' && sizes[i] === bytes)
    const may = same.length > 1 && exact.length > 0 ? exact : same
    const lowest = may[0]
    const highest = may[may.length - 1]
    // Between places it cannot tell apart, asking again for what moves no cue harms nothing.
    const told = may.slice(1).every((to, i) => !deps.shifts(joined(steps.slice(may[i], to), deps)))
    if (!told) {
      plan.unsure = true
      if (paths[lowest] !== last) plan.moves.push(deps.still(from(lowest, steps.slice(lowest))))
    } else if (lowest < steps.length && !(deps.namesOnly && paths[lowest] === last)) {
      plan.moves.push(from(lowest, steps.slice(lowest)))
      plan.counts = lowest === highest || highest < steps.length
      plan.there = !plan.counts
    } else plan.there = true
  }
  for (const path of new Set(reachable))
    if (path !== last && rows.get(path)?.row === false) {
      plan.moves.push({ ...deps.still(joined(steps, deps)), from: path })
      plan.counts = true
    }
  return plan
}

export async function planMoves<R extends QueuedRepoint>(
  collection: string,
  chains: R[][],
  deps: MoveDeps<R>,
): Promise<MovePlan<R>[]> {
  const paths = [...new Set(chains.flatMap((steps) => pathsOf(steps, deps)))]
  const held = await deps.holds(collection, paths)
  const rows = new Map(paths.map((path, i) => [path, held[i]]))
  return chains.map((steps) => planOf(steps, rows, deps))
}

// The chain once it is in, or may be: the steps the library never stood at become one. The size is
// the one its row took now, if it took any.
export function markedSteps<R extends QueuedRepoint>(
  { steps, was }: MovePlan<R>,
  is: number | null | undefined,
  deps: MoveDeps<R>,
  unsure: boolean,
): R[] {
  const before = steps.filter((s) => s.held)
  const fresh = steps.slice(before.length)
  const chain = fresh.length > 0 ? [...before, joined(fresh, deps)] : before
  const end = chain[chain.length - 1]
  const mark: MoveMark = {
    ...end.held,
    ...(chain.length === 1 && end.held === undefined && was !== undefined && { was }),
    is: is === undefined ? (end.held?.is ?? null) : is,
  }
  if (unsure) mark.unsure = true
  else delete mark.unsure
  return [...chain.slice(0, -1), { ...end, held: mark }]
}
