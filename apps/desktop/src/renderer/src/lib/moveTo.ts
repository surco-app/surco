import type { SourcePlaylistEntry } from '../../../shared/types'
import { baseName } from './baseName'
import { foldText } from './normalizeText'

export interface MoveRow {
  key: string
  title: string
  artist: string
}

// A playlist as the list draws it: its rows, and every line of it (rows and separators).
export interface MoveList {
  rows: readonly MoveRow[]
  order: readonly string[]
}

// A playlist that is not on screen, told by its rows' links and not by the list's keys. Every
// entry counts, files missing or not, so the positions are the ones its program shows.
export function moveListOf(
  entries: readonly SourcePlaylistEntry[],
  titleOf: (path: string) => { title: string; artist: string } | undefined,
): MoveList {
  const linked = entries.flatMap((entry) =>
    entry.linkId === undefined ? [] : [{ ...entry, linkId: entry.linkId }],
  )
  return {
    rows: linked
      .filter((entry) => !entry.separator)
      .map((entry) => {
        const known =
          (entry.path && titleOf(entry.path.normalize('NFC'))) || entry.preview || entry.streamed
        return {
          key: entry.linkId,
          title: known?.title || (entry.path ? baseName(entry.path) : ''),
          artist: known?.artist ?? '',
        }
      }),
    order: linked.map((entry) => entry.linkId),
  }
}

export interface MoveSpot {
  // The row it goes behind, null for the start of the playlist.
  after: string | null
  // The line it lands before, as a drop reads it: null for the end.
  before: string | null
  // The number the first row moved will show there.
  position: number
}

// How many places one query offers, so a word like "mix" does not list the whole playlist.
const SPOT_LIMIT = 50

interface Blocks {
  blocks: string[][]
  // The separators around the blocks: before the first, between each two and after the last.
  gaps: string[][]
}

function blocksOf(order: readonly string[], isSeparator: (id: string) => boolean): Blocks {
  const blocks: string[][] = []
  const gaps: string[][] = [[]]
  for (const id of order) {
    if (isSeparator(id)) {
      if (gaps.length === blocks.length) gaps.push([])
      gaps[gaps.length - 1].push(id)
    } else {
      if (gaps.length > blocks.length) blocks.push([])
      blocks[blocks.length - 1].push(id)
    }
  }
  if (gaps.length === blocks.length) gaps.push([])
  return { blocks, gaps }
}

// The playlist once the blocks holding `moving` go behind the block holding `after`. The
// separators keep their places and the blocks change around them, so there is still one
// between each two: carried along, the first block has none of its own to take.
export function blocksMoved(
  order: readonly string[],
  isSeparator: (id: string) => boolean,
  moving: ReadonlySet<string>,
  after: string | null,
): string[] {
  const { blocks, gaps } = blocksOf(order, isSeparator)
  const travels = (block: string[]): boolean => block.some((id) => moving.has(id))
  const rest = blocks.filter((block) => !travels(block))
  const at = after === null ? 0 : rest.findIndex((block) => block.includes(after)) + 1
  const next = [...rest.slice(0, at), ...blocks.filter(travels), ...rest.slice(at)]
  return [...gaps[0], ...next.flatMap((block, i) => [...block, ...gaps[i + 1]])]
}

const separatorTest = (list: MoveList): ((id: string) => boolean) => {
  const rows = new Set(list.rows.map((row) => row.key))
  return (id) => !rows.has(id)
}

export function blocksOfRows(list: MoveList, picked: ReadonlySet<string>): string[] {
  return blocksOf(list.order, separatorTest(list))
    .blocks.filter((block) => block.some((key) => picked.has(key)))
    .flat()
}

// Where `picked` can go for what was typed: the position itself first, then every track it
// names. A row lands right behind the track ahead of it, before any separator there, because
// what the DJ looks for is the track to follow and the block it belongs to.
export function moveSpots(
  list: MoveList,
  picked: ReadonlySet<string>,
  wholeBlocks: boolean,
  query: string,
): MoveSpot[] {
  const isSeparator = separatorTest(list)
  const moving = wholeBlocks ? new Set(blocksOfRows(list, picked)) : picked
  const staying = list.rows.filter((row) => !moving.has(row.key))
  if (staying.length === 0) return []
  const last = staying[staying.length - 1].key
  const q = foldText(query)
  const afters = new Set<string | null>()
  if (q === '') {
    // With nothing to move, tracks are being added, which go at the end unless told otherwise.
    for (const end of picked.size === 0 ? [last, null] : [null, last]) afters.add(end)
  } else {
    const typed = /^\d+$/.test(q) ? Number(q) : 0
    if (typed === 1) afters.add(null)
    else if (typed > 1) afters.add(staying[typed - 2]?.key ?? last)
    for (const row of staying) {
      if (afters.size >= SPOT_LIMIT) break
      if (foldText(`${row.artist} ${row.title}`).includes(q)) afters.add(row.key)
    }
  }
  const rest = list.order.filter((id) => !moving.has(id))
  return [...afters].map((after) => {
    if (wholeBlocks) {
      const rows = blocksMoved(list.order, isSeparator, moving, after).filter(
        (id) => !isSeparator(id),
      )
      const position = rows.findIndex((key) => moving.has(key)) + 1
      return { after, before: rows[position - 1 + moving.size] ?? null, position }
    }
    if (after === null) {
      // Ahead of every line, unless the playlist opens with a separator: that one stays first.
      const before = isSeparator(list.order[0]) ? staying[0].key : rest[0]
      return { after, before, position: 1 }
    }
    return {
      after,
      before: rest[rest.indexOf(after) + 1] ?? null,
      position: staying.findIndex((row) => row.key === after) + 2,
    }
  })
}
